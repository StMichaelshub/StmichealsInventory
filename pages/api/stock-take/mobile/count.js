/**
 * /api/stock-take/mobile/count: the phone counter's list and counts.
 *
 * The phone loads the list once and keeps it, so a scan is looked up on the phone and counting goes on
 * through a weak signal. Counts are sent as they are made, or kept on the phone and sent together.
 *
 * GET ?id=…                  the whole list
 *     ?id=…&since=…          only { unchanged: true } when nothing changed since the phone's copy
 *     ?id=…&barcode=…        the lines of a product whose barcode is not on the phone's list
 * PUT { counts: [{ itemId, countedQty, ageMs, seen }] }   save counts (a correction is one too)
 *     { counts: [{ itemId, clear: true, seen }] }         take a count back off
 *     ageMs is how long ago it was made; seen is when the line was last counted, as far as the phone
 *     knew. If somebody else has counted it since, theirs stays and the phone is told.
 *
 * What the system holds, and the difference from it, go to an admin only.
 */
import { isValidObjectId } from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import Category from "@/models/Category";
import Product from "@/models/Product";
import StockTake from "@/models/StockTake";
import {
  barcodeKey,
  barcodeKeys,
  clearItemCount,
  countedSince,
  isCounted,
  isOpenCount,
  isUnitsLine,
  markItemCounted,
  productBaseName,
  recalcSummary,
} from "@/lib/stockTakeCounts";
import { answerMobile, localTime, requireActiveStaff, requireMobileSession, seesSystemQty } from "@/lib/stockTakeMobile";
import {
  StockTakeError,
  changeStockTake,
  isDerivedChild,
  loadLiveProducts,
  loadLocationNotes,
  loadLocations,
  locationOf,
  setLiveFigures,
} from "@/lib/stockTakeServer";

const DAY_MS = 24 * 60 * 60 * 1000;
/** A count that took longer than this to arrive gets a note: stock can sell in between. */
const LATE_MS = 10 * 60 * 1000;

const CLOSED = new StockTakeError("This stock take is closed. Counts can no longer be changed.", 400, { closed: true });

/** Changes whenever a count is saved, so a phone can ask "anything new?" cheaply. */
const versionOf = (stockTake) => String(new Date(stockTake.updatedAt || stockTake.createdAt || 0).getTime());

/** A line as the phone holds it. */
function publicItem(item, withSystem) {
  return {
    _id: item._id,
    productId: item.productId,
    productName: item.productName,
    barcode: item.barcode || "",
    category: item.category || "",
    countedQty: item.countedQty ?? null,
    countType: item.countType || "standard",
    qtyPerPack: item.qtyPerPack || 0,
    countedBy: item.countedBy || "",
    countedAt: item.countedAt || null,
    ...(withSystem ? { systemQty: item.systemQty } : {}),
  };
}

/** The codes of the singles in each pack, by pack: scanning a single opens its pack. */
async function childBarcodesByPack(items) {
  const packIds = items.filter(isUnitsLine).map((item) => item.productId);
  const children = await Product.find({
    parentProduct: { $in: packIds },
    isChildProduct: true,
    packType: { $ne: "pack" },
    barcode: { $nin: [null, ""] },
  })
    .select("parentProduct barcode")
    .lean();
  const byPack = {};
  for (const { parentProduct, barcode } of children) byPack[parentProduct] = [byPack[parentProduct], barcode].filter(Boolean).join(",");
  return byPack;
}

async function categoryNames(items) {
  const ids = [...new Set(items.map((item) => item.category).filter((value) => isValidObjectId(value)))];
  const categories = ids.length ? await Category.find({ _id: { $in: ids } }).select("name").lean() : [];
  return Object.fromEntries(categories.map((category) => [String(category._id), category.name]));
}

async function sendList(req, res, session) {
  const { since, barcode } = req.query;
  const id = session.stockTakeId;

  if (since) {
    const head = await StockTake.findById(id).select("updatedAt createdAt status").lean();
    if (head && isOpenCount(head) && versionOf(head) === String(since)) return res.status(200).json({ success: true, unchanged: true });
  }

  const stockTake = await StockTake.findById(id).lean();
  if (!stockTake) throw new StockTakeError("Stock take not found", 404);
  if (!isOpenCount(stockTake)) throw CLOSED;
  const items = stockTake.items || [];

  if (barcode !== undefined) {
    const itemIds = await findByProductBarcode(items, String(barcode));
    return res.status(200).json({ success: true, itemIds });
  }

  const locations = await loadLocations();
  const [live, childBarcodes, notes, categories] = await Promise.all([
    loadLiveProducts(stockTake, items),
    childBarcodesByPack(items),
    loadLocationNotes(stockTake, locations),
    categoryNames(items),
  ]);
  const withSystem = seesSystemQty(session);
  return res.status(200).json({
    success: true,
    version: versionOf(stockTake),
    seesSystemQty: withSystem,
    stockTake: { reference: stockTake.reference, title: stockTake.title, locationName: locationOf(stockTake, locations).name },
    items: items.map((item) => {
      const product = live.get(String(item.productId));
      if (!isCounted(item)) setLiveFigures(item, product);
      const line = publicItem(item, withSystem);
      // The product's codes today: one can be added after the list was made
      if (product?.barcode) line.barcode = product.barcode;
      if (childBarcodes[item.productId]) line.childBarcodes = childBarcodes[item.productId];
      if (notes[item.productId]) line.note = notes[item.productId];
      line.categoryName = categories[item.category] || (isValidObjectId(item.category) ? "" : item.category || "");
      return line;
    }),
  });
}

/** Lines whose product carries a barcode the phone does not know yet (added in the last few minutes). */
async function findByProductBarcode(items, barcode) {
  const wanted = barcodeKey(barcode);
  if (!wanted) return [];
  const products = await Product.find({ barcode: { $regex: wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } })
    .select("barcode isChildProduct parentProduct packType")
    .limit(25)
    .lean();
  const ids = new Set(
    products
      .filter((product) => barcodeKeys(product.barcode).includes(wanted))
      .map((product) => String(isDerivedChild(product) ? product.parentProduct : product._id))
  );
  return items.filter((item) => ids.has(String(item.productId))).map((item) => String(item._id));
}

async function saveCounts(req, res, session) {
  const counts = (Array.isArray(req.body?.counts) ? req.body.counts : []).slice(0, 5000);
  if (counts.length === 0) throw new StockTakeError("No counts provided");
  await requireActiveStaff(session);
  const by = session.staffName || "Phone";
  const withSystem = seesSystemQty(session);

  const { stockTake, ...result } = await changeStockTake(session.stockTakeId, async (current, dbSession) => {
    if (!isOpenCount(current)) throw CLOSED;
    const was = versionOf(current);
    if (current.status === "draft") {
      current.status = "in-progress";
      current.startedAt = current.startedAt || new Date();
    }

    // A line sent to the manager a moment ago has moved to the part that was sent (mobile/send.js). A
    // count made on another phone meanwhile goes there, as long as the manager has not approved it.
    const sent = counts.some((entry) => !current.items.id(entry?.itemId))
      ? await StockTake.find({ sentFrom: current._id, status: "completed" }).session(dbSession)
      : [];
    const find = (itemId) => {
      const line = current.items.id(itemId);
      if (line) return { line };
      const part = sent.find((candidate) => candidate.items.id(itemId));
      return part ? { line: part.items.id(itemId), part } : {};
    };

    const targets = counts.map((entry) => ({ entry, ...find(entry?.itemId) }));
    const live = await loadLiveProducts(current, targets.map(({ line }) => line).filter(Boolean), dbSession);
    const saved = [];
    const rejected = [];
    const changedParts = new Set();
    const now = new Date();

    for (const { entry, line, part } of targets) {
      const refuse = (reason) => rejected.push({ itemId: entry?.itemId, product: productBaseName(line?.productName), reason });
      if (!line) {
        refuse("no longer on this stock take");
        continue;
      }
      if (countedSince(line, entry.seen, by)) {
        refuse(`${line.countedBy || "somebody else"} has counted it since (${line.countedQty}). Open it to correct that or add to it`);
        continue;
      }
      if (entry.clear) {
        if (part) refuse("already sent to the manager, who can change it");
        else {
          clearItemCount(line);
          saved.push(line);
        }
        continue;
      }
      const quantity = Number(entry.countedQty);
      if (entry.countedQty === null || entry.countedQty === "" || !Number.isFinite(quantity) || quantity < 0) {
        refuse("a count must be zero or more");
        continue;
      }
      const age = Math.min(Math.max(Number(entry.ageMs) || 0, 0), DAY_MS);
      const madeAt = new Date(now.getTime() - age);
      setLiveFigures(line, live.get(String(line.productId)));
      markItemCounted(line, quantity, by, madeAt);
      line.notes = age > LATE_MS ? `Counted ${localTime(madeAt)}, reached the system ${localTime(now)}. Check sales in between.` : "";
      saved.push(line);
      if (part) changedParts.add(part);
    }

    for (const part of changedParts) {
      recalcSummary(part);
      await part.save({ session: dbSession });
    }
    return { was, items: saved.map((line) => publicItem(line, withSystem)), rejected };
  });

  return res.status(200).json({ success: true, ...result, version: versionOf(stockTake) });
}

export default function handler(req, res) {
  return answerMobile(res, "count", async () => {
    if (!["GET", "PUT"].includes(req.method)) throw new StockTakeError("Method not allowed", 405);
    const session = requireMobileSession(req);
    await mongooseConnect();
    return req.method === "GET" ? sendList(req, res, session) : saveCounts(req, res, session);
  });
}
