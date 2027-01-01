/**
 * Stock take work done on the server, shared by the computer's API (pages/api/stock-take) and the
 * phone counter's (pages/api/stock-take/mobile): changing a count safely, choosing its products, and
 * keeping its system figures up to date.
 */
import mongoose from "mongoose";
import StockTake from "@/models/StockTake";
import Product from "@/models/Product";
import Store from "@/models/Store";
import { hasNoLocation, isProductAt } from "@/lib/locationScope";
import { loadStockRules, locationIdOf, stockAt } from "@/lib/locationStock";
import { isCounted, isOpenCount, isUnitsLine, recalcSummary } from "@/lib/stockTakeCounts";

/** Something the person can put right. `extra` goes into the answer beside the message. */
export class StockTakeError extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/**
 * Changes a stock take in one step: loads it, lets `change` alter it, brings its totals up to date and
 * saves it. When two people save at the same moment, the second is run again on what the first one
 * saved, so no count is lost. Stock written by `change` with the same session moves with it or not at all.
 */
export async function changeStockTake(id, change) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const stockTake = await StockTake.findById(id).session(session);
      if (!stockTake) throw new StockTakeError("Stock take not found", 404);
      const extra = await change(stockTake, session);
      recalcSummary(stockTake);
      await stockTake.save({ session });
      result = { stockTake: stockTake.toObject(), ...extra };
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/* ─── Locations ─────────────────────────────────────────────────────── */

export async function loadLocations() {
  const stores = await Store.find({}).select("locations._id locations.name").lean();
  return stores.flatMap((store) => store.locations || []).filter((location) => location?.name);
}

const sameText = (left, right) => String(left || "").trim().toLowerCase() === String(right || "").trim().toLowerCase();

/** The location a stock take is for. A renamed one is found by its id, an older count by its name. */
export function locationOf(stockTake, locations) {
  return (
    locations.find((location) => stockTake.locationId && String(location._id) === String(stockTake.locationId)) ||
    locations.find((location) => sameText(location.name, stockTake.locationName)) || {
      _id: stockTake.locationId,
      name: stockTake.locationName,
    }
  );
}

/** Whose stock this stock take counts: { rules, locationId } for lib/locationStock. */
export async function stockPlaceOfCount(stockTake, session) {
  const rules = await loadStockRules(Store, { session });
  return { rules, locationId: locationIdOf(rules, stockTake.locationId, stockTake.locationName) };
}

/**
 * Until each location has its own stock, the system keeps one quantity for a product however many
 * locations it is kept at. So a product that is also kept somewhere else has to be counted there too:
 * "Also at Warehouse", by product id.
 */
export async function loadLocationNotes(stockTake, locations) {
  const { rules } = await stockPlaceOfCount(stockTake);
  if (rules.separate) return {};
  const here = locationOf(stockTake, locations);
  const others = locations.filter((location) => String(location._id) !== String(here._id) && !sameText(location.name, here.name));
  const products = await Product.find({ _id: { $in: productIdsOf(stockTake.items) }, "locations.0": { $exists: true } })
    .select("locations")
    .lean();
  const notes = {};
  for (const product of products) {
    const elsewhere = others.filter((location) => isProductAt(product, location)).map((location) => location.name);
    if (elsewhere.length > 0) notes[product._id] = `${isProductAt(product, here) ? "Also at" : "Kept at"} ${elsewhere.join(", ")}`;
  }
  return notes;
}

/* ─── Which products are counted ────────────────────────────────────── */

/** Everything stock is kept of. Rooms are booked, not counted. */
export const COUNTED_PRODUCTS = { isArchived: { $ne: true }, isStockManaged: true, productType: { $ne: "room" } };

const PRODUCT_FIELDS = "name barcode category quantity stockByLocation costPrice packType qtyPerPack isChildProduct parentProduct locations";

/** A single sold out of a pack. It is counted on the pack's units line, never on its own. */
export const isDerivedChild = (product) => Boolean(product?.isChildProduct && product?.packType !== "pack");

/**
 * The products for a list, with the stock of the location being counted as their quantity.
 * @param {string} [where] "here" the stock take's own location, "all" every location, "none" products
 *   with no location set, or another location's id or name
 */
export async function findProductsToCount({ stockTake, vendorIds = [], categoryIds = [], productIds = [], where = "all", session }) {
  const filter = { ...COUNTED_PRODUCTS };
  if (productIds.length > 0) filter._id = { $in: productIds };
  if (vendorIds.length > 0) filter.vendors = { $in: vendorIds };
  if (categoryIds.length > 0) filter.category = { $in: categoryIds };
  const { rules, locationId } = await stockPlaceOfCount(stockTake, session);
  const found = await Product.find(filter).select(PRODUCT_FIELDS).sort({ name: 1 }).session(session || null).lean();
  const products = found.map((product) => ({ ...product, quantity: stockAt(product, rules, locationId) }));
  if (where === "all") return products;
  if (where === "none") return products.filter(hasNoLocation);
  const locations = await loadLocations();
  const place =
    where === "here"
      ? locationOf(stockTake, locations)
      : locations.find((location) => String(location._id) === where || sameText(location.name, where));
  // Stock that is here counts even if this location doesn't sell the product any more
  const isHere = (product) => where === "here" && rules.separate && product.quantity !== 0;
  return products.filter((product) => isProductAt(product, place) || isHere(product));
}

const unitCost = (costPrice, size) => Math.round(((Number(costPrice) || 0) / (size || 1)) * 100) / 100;

/** The lines a product adds to a count: one, or a packs line and a units line. */
export function buildStockTakeItems(products = []) {
  const items = [];
  for (const product of products) {
    if (!product || isDerivedChild(product)) continue;
    const size = product.packType === "pack" ? Number(product.qtyPerPack) || 1 : 1;
    const line = {
      productId: product._id,
      productName: product.name,
      barcode: product.barcode || "",
      category: product.category || "",
      systemQty: Number(product.quantity) || 0,
      countedQty: null,
      costPrice: Number(product.costPrice) || 0,
      countType: "standard",
      qtyPerPack: size > 1 ? size : 0,
    };
    items.push(line);
    if (size > 1) {
      items.push({
        ...line,
        productName: `${product.name} (Units)`,
        barcode: product.barcode ? `${product.barcode}-LU` : "",
        systemQty: 0,
        costPrice: unitCost(product.costPrice, size),
        countType: "loose-units",
      });
    }
  }
  return items;
}

/* ─── The system's figures ──────────────────────────────────────────── */

export function productIdsOf(items = []) {
  return [...new Set((items || []).map((item) => String(item?.productId || "")).filter((id) => mongoose.isValidObjectId(id)))];
}

/** The products on a count as they are now at its location, by id. */
export async function loadLiveProducts(stockTake, items, session) {
  const { rules, locationId } = await stockPlaceOfCount(stockTake, session);
  const products = await Product.find({ _id: { $in: productIdsOf(items) } })
    .select("quantity stockByLocation costPrice qtyPerPack barcode")
    .session(session || null)
    .lean();
  return new Map(products.map((product) => [String(product._id), { ...product, quantity: stockAt(product, rules, locationId) }]));
}

/** Sets what a line is counted against to what the system holds now. */
export function setLiveFigures(item, product) {
  if (!product) return;
  const units = isUnitsLine(item);
  // Stock is held in packs, so the units line has no figure of its own
  item.systemQty = units ? 0 : Number(product.quantity) || 0;
  item.costPrice = units ? unitCost(product.costPrice, item.qtyPerPack || product.qtyPerPack) : Number(product.costPrice) || 0;
}

/**
 * Brings the lines not counted yet up to what the system holds now. A counted line keeps the figure it
 * was counted against: otherwise a sale after the count would read as a difference the count never found.
 */
export async function refreshUncountedLines(stockTake, session) {
  if (!isOpenCount(stockTake)) return;
  const waiting = stockTake.items.filter((item) => !isCounted(item));
  if (waiting.length === 0) return;
  const live = await loadLiveProducts(stockTake, waiting, session);
  for (const item of waiting) setLiveFigures(item, live.get(String(item.productId)));
}
