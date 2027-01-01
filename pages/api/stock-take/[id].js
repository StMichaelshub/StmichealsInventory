// pages/api/stock-take/[id].js
import { isValidObjectId } from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import StockTake from "@/models/StockTake";
import Product from "@/models/Product";
import Category from "@/models/Category";
import Vendor from "@/models/Vendor";
import { authMiddleware, isAdmin, isBasicStaff, isStaff } from "@/lib/auth-middleware";
import {
  COUNTED_PRODUCTS,
  StockTakeError,
  buildStockTakeItems,
  changeStockTake,
  findProductsToCount,
  loadLiveProducts,
  loadLocationNotes,
  loadLocations,
  locationOf,
  refreshUncountedLines,
  setLiveFigures,
} from "@/lib/stockTakeServer";
import { applyCountsToStock, rememberAppliedChanges } from "@/lib/stockTakeAdjust";
import {
  clearItemCount,
  countedSince,
  groupByProduct,
  isCounted,
  isOpenCount,
  isUnitsLine,
  markItemCounted,
  markItemZeroed,
  productBaseName,
} from "@/lib/stockTakeCounts";

/* ─── What the count page needs ─────────────────────────────────────── */

const textValues = (values) => [...new Set((values || []).map((value) => String(value || "").trim()).filter(Boolean))];
const byLabel = (left, right) => left.label.localeCompare(right.label);

/** The choices in "Create List". */
async function getBuilderOptions(stockTake, locations) {
  const [categoryValues, vendors] = await Promise.all([
    Product.distinct("category", COUNTED_PRODUCTS),
    Vendor.find({ isActive: true }).select("_id companyName").lean(),
  ]);
  const categories = textValues(categoryValues);
  const named = await Category.find({ _id: { $in: categories.filter((value) => isValidObjectId(value)) } }).select("name").lean();
  const nameById = new Map(named.map((category) => [String(category._id), category.name]));
  const here = locationOf(stockTake, locations);

  return {
    categories: categories.map((value) => ({ value, label: nameById.get(value) || value })).sort(byLabel),
    vendors: vendors.map((vendor) => ({ value: String(vendor._id), label: vendor.companyName || String(vendor._id) })).sort(byLabel),
    here: here.name,
    otherLocations: locations
      .filter((location) => String(location._id) !== String(here._id))
      .map((location) => ({ value: String(location._id), label: location.name }))
      .sort(byLabel),
  };
}

/* ─── Changing it ───────────────────────────────────────────────────── */

// Once counting is finished only an admin may still change the counts. A cancelled one stays closed.
function requireEditable({ req, stockTake }) {
  if (isOpenCount(stockTake)) return;
  if (stockTake.status === "cancelled") {
    throw new StockTakeError("This stock take was cancelled and can no longer be changed");
  }
  if (!isAdmin(req)) {
    throw new StockTakeError(`This stock take is ${stockTake.status}. Only an admin can change it now.`, 403);
  }
}

function requireListOpen(context) {
  requireEditable(context);
  if (context.stockTake.adjustmentApplied) {
    throw new StockTakeError("Stock was already adjusted from this list. Start a new stock take to count a different one.");
  }
}

function startCounting(stockTake) {
  if (stockTake.status !== "draft") return;
  stockTake.status = "in-progress";
  stockTake.startedAt = stockTake.startedAt || new Date();
}

const idList = (values) => textValues(Array.isArray(values) ? values : []);
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** When stock was already adjusted from this count, stock follows a corrected count straight away. */
async function followWithStock({ stockTake, session }, productIds) {
  if (!stockTake.adjustmentApplied) return "";
  const changed = await applyCountsToStock(stockTake, session, productIds);
  return changed > 0 ? `. Stock updated for ${plural(changed, "product")}` : "";
}

const ACTIONS = {
  start({ stockTake }) {
    if (stockTake.status !== "draft") throw new StockTakeError("Can only start a draft stock take");
    startCounting(stockTake);
    return "Stock take started";
  },

  async "create-list"(context) {
    requireListOpen(context);
    const { req, stockTake, session } = context;
    const where = String(req.body.where || "here");
    const products = await findProductsToCount({
      stockTake,
      session,
      where,
      vendorIds: idList(req.body.vendorIds),
      categoryIds: idList(req.body.categoryIds),
    });
    const items = buildStockTakeItems(products);
    if (items.length === 0) {
      throw new StockTakeError(
        where === "here"
          ? `No products kept at ${stockTake.locationName} match. Choose another location in the list, or set where products are kept on their own pages.`
          : "No products match these choices"
      );
    }
    stockTake.items = items;
    startCounting(stockTake);
    return `${plural(groupByProduct(items).length, "product")} added to the stock take list`;
  },

  async "add-items"(context) {
    requireEditable(context);
    const { req, stockTake, session } = context;
    const productIds = idList(req.body.productIds).filter((value) => isValidObjectId(value));
    if (productIds.length === 0) throw new StockTakeError("Select at least one product to add");
    const listed = new Set(stockTake.items.map((item) => String(item.productId)));
    const products = await findProductsToCount({ stockTake, session, productIds });
    const items = buildStockTakeItems(products.filter((product) => !listed.has(String(product._id))));
    if (items.length === 0) throw new StockTakeError("Those products are already on this stock take, or stock is not kept of them");
    stockTake.items.push(...items);
    startCounting(stockTake);
    return `${plural(groupByProduct(items).length, "product")} added to the stock take`;
  },

  "clear-list"(context) {
    requireListOpen(context);
    context.stockTake.items = [];
    return "Stock take list cleared";
  },

  async "update-counts"(context) {
    requireEditable(context);
    const { req, stockTake, session, by } = context;
    startCounting(stockTake);
    rememberAppliedChanges(stockTake);

    const updates = (Array.isArray(req.body.items) ? req.body.items : [])
      .map((update) => ({ ...update, line: stockTake.items.id(update?._id) }))
      .filter((update) => update.line);
    const open = isOpenCount(stockTake);
    // Counted now, so compared with what the system holds now. A finished count keeps its own figures.
    const live = open ? await loadLiveProducts(stockTake, updates.map((update) => update.line), session) : new Map();

    const kept = [];
    for (const { line, countedQty, seen, reason, notes } of updates) {
      if (countedQty !== undefined && countedSince(line, seen, by)) {
        kept.push(`${productBaseName(line.productName)} was not saved: ${line.countedBy} has counted it since (${line.countedQty})`);
        continue;
      }
      if (countedQty === null || countedQty === "") {
        if (!open) throw new StockTakeError("A finished stock take keeps a count for every product. Enter 0 if there is none.");
        clearItemCount(line);
      } else if (countedQty !== undefined) {
        const quantity = Number(countedQty);
        if (!Number.isFinite(quantity) || quantity < 0) throw new StockTakeError(`Enter zero or more for ${line.productName}`);
        setLiveFigures(line, live.get(String(line.productId)));
        markItemCounted(line, quantity, by);
      }
      if (reason !== undefined) line.reason = String(reason || "").trim();
      if (notes !== undefined) line.notes = String(notes || "").trim();
    }
    const stockNote = await followWithStock(context, updates.map((update) => update.line.productId));
    return { message: `Counts saved${stockNote}`, kept };
  },

  async "zero-uncounted"(context) {
    requireEditable(context);
    const { stockTake, session, by } = context;
    rememberAppliedChanges(stockTake);
    await refreshUncountedLines(stockTake, session);
    const zeroed = stockTake.items.filter((item) => {
      if (!isCounted(item)) return true;
      // Stock below zero that nobody found on the shelf either
      return !isUnitsLine(item) && Number(item.systemQty) < 0 && !(Number(item.countedQty) > 0) && !item.zeroed;
    });
    if (zeroed.length === 0) throw new StockTakeError("There is nothing uncounted, or below zero, to set to 0");
    zeroed.forEach((item) => markItemZeroed(item, by));
    const stockNote = await followWithStock(context, zeroed.map((item) => item.productId));
    return `${plural(groupByProduct(zeroed).length, "product")} set to 0${stockNote}`;
  },

  "remove-uncounted"(context) {
    requireEditable(context);
    const { stockTake } = context;
    // Whole products only: a pack with one side counted stays, or its other side would never be asked for
    const started = new Set(stockTake.items.filter(isCounted).map((item) => String(item.productId)));
    const staying = stockTake.items.filter((item) => started.has(String(item.productId)));
    const removed = groupByProduct(stockTake.items).length - groupByProduct(staying).length;
    if (removed === 0) throw new StockTakeError("There are no uncounted products to remove");
    stockTake.items = staying;
    return `${plural(removed, "uncounted product")} removed from the stock take`;
  },

  complete({ req, stockTake }) {
    if (!isAdmin(req)) throw new StockTakeError("Only admins can complete a stock take", 403);
    if (stockTake.status !== "in-progress") throw new StockTakeError("Can only complete an in-progress stock take");
    if (stockTake.items.length === 0) throw new StockTakeError("Create a list before completing this stock take");
    if (!stockTake.items.every(isCounted)) {
      throw new StockTakeError("Count, zero or remove what is not counted before completing. A pack needs both its packs and its units.");
    }
    stockTake.status = "completed";
    stockTake.completedAt = new Date();
    return "Stock take completed";
  },

  approve({ stockTake, by }) {
    if (stockTake.status !== "completed") throw new StockTakeError("Can only approve a completed stock take");
    stockTake.status = "approved";
    stockTake.approvedBy = by;
    stockTake.approvedAt = new Date();
    return "Stock take approved";
  },

  async "apply-adjustments"({ stockTake, session }) {
    if (stockTake.status !== "approved") throw new StockTakeError("Stock take must be approved before applying adjustments");
    if (stockTake.adjustmentApplied) throw new StockTakeError("Adjustments already applied");
    const adjustedCount = await applyCountsToStock(stockTake, session);
    return { message: `Stock adjusted for ${plural(adjustedCount, "product")}`, adjustedCount };
  },

  cancel({ stockTake }) {
    if (stockTake.adjustmentApplied) throw new StockTakeError("Cannot cancel after adjustments are applied");
    stockTake.status = "cancelled";
    return "Stock take cancelled";
  },

  async "zero-all"(context) {
    const { req, stockTake, session, by } = context;
    if (!isAdmin(req)) throw new StockTakeError("Only admins can zero all stock", 403);
    requireEditable(context);
    startCounting(stockTake);
    rememberAppliedChanges(stockTake);
    if (stockTake.items.length === 0) {
      stockTake.items = buildStockTakeItems(await findProductsToCount({ stockTake, session, where: "here" }));
      if (stockTake.items.length === 0) throw new StockTakeError(`There are no products kept at ${stockTake.locationName} to zero`);
    }
    if (isOpenCount(stockTake)) {
      const live = await loadLiveProducts(stockTake, stockTake.items, session);
      stockTake.items.forEach((item) => setLiveFigures(item, live.get(String(item.productId))));
    }
    stockTake.items.forEach((item) => markItemZeroed(item, by));
    const stockNote = await followWithStock(context, null);
    return `All ${plural(groupByProduct(stockTake.items).length, "product")} set to 0${stockNote}`;
  },
};

const MANAGER_ACTIONS = ["approve", "apply-adjustments", "cancel"];
/** After these the products on the list are different. */
const LIST_ACTIONS = ["create-list", "add-items", "zero-all"];

/* ─── The API ───────────────────────────────────────────────────────── */

async function handleGet(req, res, id) {
  let stockTake = await StockTake.findById(id).lean();
  if (!stockTake) throw new StockTakeError("Stock take not found", 404);
  if (isOpenCount(stockTake)) {
    ({ stockTake } = await changeStockTake(id, (open, session) => refreshUncountedLines(open, session)));
  }
  // The open page asks now and then whether somebody has counted more
  const { since } = req.query;
  if (since && String(new Date(stockTake.updatedAt).getTime()) === String(since)) {
    return res.status(200).json({ success: true, unchanged: true });
  }
  const locations = await loadLocations();
  const [locationNotes, builderOptions] = await Promise.all([
    loadLocationNotes(stockTake, locations),
    since ? undefined : getBuilderOptions(stockTake, locations),
  ]);
  return res.status(200).json({ success: true, stockTake, locationNotes, builderOptions });
}

async function handlePut(req, res, id) {
  const { action } = req.body || {};
  if (!Object.hasOwn(ACTIONS, action)) throw new StockTakeError("Unknown action");
  if (MANAGER_ACTIONS.includes(action) && isBasicStaff(req)) {
    throw new StockTakeError("Approving, applying or cancelling a stock take is for a manager", 403);
  }
  const by = req.user?.name || "Admin";
  const { stockTake, ...result } = await changeStockTake(id, async (current, session) => {
    const outcome = await ACTIONS[action]({ req, stockTake: current, session, by });
    return typeof outcome === "string" ? { message: outcome } : outcome;
  });
  const locationNotes = LIST_ACTIONS.includes(action) ? await loadLocationNotes(stockTake, await loadLocations()) : undefined;
  return res.status(200).json({ success: true, ...result, stockTake, locationNotes });
}

async function handleDelete(req, res, id) {
  if (isBasicStaff(req)) throw new StockTakeError("Deleting a stock take is for a manager", 403);
  const stockTake = await StockTake.findById(id).select("adjustmentApplied").lean();
  if (!stockTake) throw new StockTakeError("Stock take not found", 404);
  if (stockTake.adjustmentApplied) throw new StockTakeError("Cannot delete a stock take with applied adjustments");
  await StockTake.deleteOne({ _id: id });
  return res.status(200).json({ success: true, message: "Stock take deleted" });
}

const HANDLERS = { GET: handleGet, PUT: handlePut, DELETE: handleDelete };

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (!isStaff(req)) {
    return res.status(403).json({ success: false, message: "Insufficient permissions" });
  }
  const { id } = req.query;
  if (!isValidObjectId(id)) {
    return res.status(400).json({ success: false, message: "Invalid stock take ID" });
  }
  const run = HANDLERS[req.method];
  if (!run) return res.status(405).json({ success: false, message: "Method not allowed" });

  try {
    await mongooseConnect();
    return await run(req, res, id);
  } catch (error) {
    if (error instanceof StockTakeError) {
      return res.status(error.status).json({ success: false, message: error.message, ...error.extra });
    }
    console.error(`Stock take ${req.method} error:`, error);
    return res.status(500).json({ success: false, message: "Something went wrong. Please try again." });
  }
}
