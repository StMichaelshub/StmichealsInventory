/**
 * Server helpers for the Bakery page.
 */
import mongoose from "mongoose";
import Product from "@/models/Product";
import Store from "@/models/Store";
import { Category } from "@/models/Category";
import { StockMovement } from "@/models/StockMovement";
import { BakeryBatch, BakeryLoss } from "@/models/Bakery";
import { deriveChildQty } from "@/lib/syncPackQty";
import { getTodayDateKey } from "@/lib/dateFilter";

// Sales saved when a bakery batch is closed at the Warehouse till
// (sales-point-app, BAKERY tab). The Bakery page here only reads the batches.
export const BAKERY_SALES_CHANNEL = "BAKERY_BATCH";

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export const toMoney = (value) => {
  const number = Number(value || 0);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : 0;
};

export const toQty = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 10000) / 10000 : NaN;
};

export function resolveDayKey(value) {
  const key = String(value || "").trim();
  return DATE_KEY.test(key) ? key : getTodayDateKey();
}

/** Start and end of a Lagos day (UTC+1, no daylight saving). */
export function getLagosDayRange(dayKey) {
  return {
    start: new Date(`${dayKey}T00:00:00.000+01:00`),
    end: new Date(`${dayKey}T23:59:59.999+01:00`),
  };
}

export const getActor = (req) => ({
  id: String(req.user?.id || req.user?._id || ""),
  name: String(req.user?.name || req.user?.email || "Staff"),
});

export const newRequestId = (value) => {
  const id = String(value || "").trim().slice(0, 100);
  return id || undefined;
};

export async function findLocation(locationId) {
  if (!locationId || !mongoose.Types.ObjectId.isValid(String(locationId))) return null;
  const store = await Store.findOne({ "locations._id": new mongoose.Types.ObjectId(String(locationId)) })
    .select("locations._id locations.name locations.isActive")
    .lean();
  const location = store?.locations?.find((loc) => String(loc._id) === String(locationId));
  return location ? { _id: location._id, name: location.name } : null;
}

const normalizeToken = (value) => String(value || "").trim().toLowerCase();

// Bakery products are the products in the Pastry category (and categories under it).
export const BAKERY_CATEGORY_LABEL = "Pastry";
const BAKERY_CATEGORY_NAME = /^\s*pastr(y|ies)\s*$/i;

/**
 * The Pastry category and every category under it.
 * Returns { ids, names, values } where `values` matches Product.category
 * (normally the category id as text; older products may hold the name).
 */
export async function getBakeryCategories() {
  const categories = await Category.find({}).select("_id name parent").lean();
  const ids = new Set(categories.filter((category) => BAKERY_CATEGORY_NAME.test(category.name || "")).map((category) => String(category._id)));
  let grew = ids.size > 0;
  while (grew) {
    grew = false;
    for (const category of categories) {
      if (category.parent && ids.has(String(category.parent)) && !ids.has(String(category._id))) {
        ids.add(String(category._id));
        grew = true;
      }
    }
  }
  const names = categories.filter((category) => ids.has(String(category._id))).map((category) => String(category.name || ""));
  const values = [...ids, ...names, ...names.map((name) => name.trim())];
  return { ids: [...ids], names, values: [...new Set(values.filter(Boolean))] };
}

export const NO_BAKERY_CATEGORY_MESSAGE = `There's no ${BAKERY_CATEGORY_LABEL} category. Add it in Products → Categories first.`;

/**
 * The bakery works from the Warehouse for now. Found by name ("Warehouse", or a
 * name containing it), then by the location the store website uses.
 * Returns { _id, name, categoryIds } or null.
 */
export async function getBakeryLocation() {
  const store = await Store.findOne({ "locations.0": { $exists: true } })
    .select("locations._id locations.name locations.publicSite locations.categories")
    .lean();
  const locations = store?.locations || [];
  const location =
    locations.find((loc) => normalizeToken(loc.name) === "warehouse") ||
    locations.find((loc) => /warehouse/i.test(loc.name || "")) ||
    locations.find((loc) => loc.publicSite === "store");
  if (!location) return null;
  return {
    _id: location._id,
    name: location.name,
    categoryIds: (location.categories || []).map(String),
  };
}

/** True when the till at `location` lists this product (the same check the till uses). */
export function isProductAtLocation(product, location) {
  const tokens = new Set([normalizeToken(location.name), normalizeToken(location._id)]);
  return (Array.isArray(product.locations) ? product.locations : []).some((entry) => tokens.has(normalizeToken(entry)));
}

/**
 * Makes sure the bakery location's till can sell these products: each product is
 * assigned to the location, and its category is on that location's till.
 * Runs inside the baking transaction. Returns the names of what was added.
 */
export async function putProductsOnTill(productIds, location, { session } = {}) {
  const ids = [...new Set(productIds.map(String))];
  const products = await Product.find({ _id: { $in: ids } })
    .select("_id name category locations")
    .session(session || null)
    .lean();

  const missingProducts = products.filter((product) => !isProductAtLocation(product, location));
  if (missingProducts.length) {
    await Product.updateMany(
      { _id: { $in: missingProducts.map((product) => product._id) } },
      { $addToSet: { locations: location.name } },
      { session: session || undefined }
    );
  }

  const onTill = new Set(location.categoryIds || []);
  const missingCategoryIds = [
    ...new Set(products.map((product) => String(product.category || "")).filter((id) => mongoose.Types.ObjectId.isValid(id))),
  ].filter((id) => !onTill.has(id));

  let addedCategories = [];
  if (missingCategoryIds.length) {
    addedCategories = await Category.find({ _id: { $in: missingCategoryIds } })
      .select("_id name")
      .session(session || null)
      .lean();
    if (addedCategories.length) {
      const categoryIds = addedCategories.map((category) => category._id);
      await Store.updateOne(
        { "locations._id": location._id },
        { $addToSet: { "locations.$.categories": { $each: categoryIds } } },
        { session: session || undefined }
      );
      // A category with no locations listed already shows everywhere: leave it alone.
      await Category.updateMany(
        { _id: { $in: categoryIds }, "locations.0": { $exists: true } },
        { $addToSet: { locations: location.name } },
        { session: session || undefined }
      );
    }
  }

  return {
    products: missingProducts.map((product) => product.name),
    categories: addedCategories.map((category) => String(category.name || "").trim()),
  };
}

/**
 * Checks product lines from the page and loads name, cost and category.
 * Lines for the same product are added together. With `allowedCategories`
 * (Product.category values), products outside them are refused, except the ids
 * in `alwaysAllowIds` (products already on a batch being corrected).
 * Returns { items } or { error }.
 */
export async function loadProductLines(lines, { qtyField = "qty", allowedCategories = null, alwaysAllowIds = null } = {}) {
  const merged = new Map();
  for (const line of Array.isArray(lines) ? lines : []) {
    const productId = String(line?.productId || "");
    const qty = toQty(line?.[qtyField] ?? line?.qty);
    if (!productId && !qty) continue;
    if (!mongoose.Types.ObjectId.isValid(productId)) return { error: "Pick a product for every line." };
    if (!Number.isFinite(qty) || qty <= 0) return { error: "Every quantity must be more than zero." };
    merged.set(productId, toQty((merged.get(productId) || 0) + qty));
  }
  if (merged.size === 0) return { error: "Add at least one product." };

  const products = await Product.find({ _id: { $in: [...merged.keys()] } })
    .select("_id name costPrice category isArchived productType")
    .lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));

  const items = [];
  for (const [productId, qty] of merged) {
    const product = byId.get(productId);
    if (!product || product.isArchived) return { error: "One of the products was not found or is archived." };
    if (product.productType === "room") return { error: `${product.name} is a room, not a bakery product.` };
    if (
      allowedCategories &&
      !allowedCategories.includes(String(product.category || "")) &&
      !alwaysAllowIds?.has(productId)
    ) {
      return { error: `${product.name} isn't in the ${BAKERY_CATEGORY_LABEL} category, so it can't be used here.` };
    }
    items.push({
      productId: product._id,
      name: product.name,
      category: String(product.category || ""),
      qty,
      unitCost: toMoney(product.costPrice),
    });
  }
  return { items };
}

/**
 * Changes stock for products, inside the given database transaction.
 * changes: [{ productId, units }] with units signed (+ adds, - removes).
 * A single unit of a pack product changes the parent pack (6 of a 12-pack = 0.5),
 * the same as till sales do. The bakery works from the Warehouse, which has whatever part of quantity
 * no other location holds (lib/locationStock.js).
 *
 * Returns { resolved, deriveIds }: resolved lists what changed per stock record
 * (for stock history), and deriveIds must go to syncDerivedQuantities() after
 * the transaction commits.
 */
export async function applyStockChanges(changes, { session } = {}) {
  const ids = [...new Set(changes.map((change) => String(change.productId)))];
  const products = await Product.find({ _id: { $in: ids } })
    .select("_id name isChildProduct parentProduct packType qtyPerPack")
    .session(session || null)
    .lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));

  const parentIds = products
    .filter((product) => product.isChildProduct && product.parentProduct && product.packType !== "pack")
    .map((product) => String(product.parentProduct));
  const parents = parentIds.length
    ? await Product.find({ _id: { $in: parentIds } }).select("_id qtyPerPack").session(session || null).lean()
    : [];
  const parentById = new Map(parents.map((parent) => [String(parent._id), parent]));

  const increments = new Map();
  const deriveIds = new Set();
  const resolved = [];

  for (const change of changes) {
    const product = byId.get(String(change.productId));
    if (!product) throw new Error("Product not found");
    const units = Number(change.units);
    if (!units) continue;

    let targetId = String(product._id);
    let amount = units;
    let note = "";
    const parent = product.isChildProduct && product.packType !== "pack"
      ? parentById.get(String(product.parentProduct))
      : null;
    if (parent && Number(parent.qtyPerPack) > 0) {
      targetId = String(parent._id);
      amount = units / Number(parent.qtyPerPack);
      note = `${Math.abs(units)} unit(s) of ${product.name}`;
      deriveIds.add(targetId);
    } else if (product.packType === "pack" && Number(product.qtyPerPack) > 0) {
      deriveIds.add(targetId);
    }

    increments.set(targetId, (increments.get(targetId) || 0) + amount);
    resolved.push({
      sourceProductId: product._id,
      productId: targetId,
      quantity: Math.abs(toQty(amount)),
      unitsAbs: Math.abs(units),
      note,
    });
  }

  const operations = [...increments.entries()]
    .map(([productId, amount]) => [productId, toQty(amount)])
    .filter(([, amount]) => amount)
    .map(([productId, amount]) => ({
      updateOne: { filter: { _id: productId }, update: { $inc: { quantity: amount } } },
    }));
  if (operations.length) await Product.bulkWrite(operations, { session: session || undefined });

  return { resolved, deriveIds: [...deriveIds] };
}

export async function syncDerivedQuantities(ids = []) {
  for (const id of ids) {
    await deriveChildQty(id);
  }
}

// How each kind of bakery stock change shows in stock history (and stock reports).
const MOVEMENT_KINDS = {
  production: { reason: "Restock", vendorName: "Bakery production", stockIn: true },
  loss: { reason: "Operational Loss", vendorName: "", stockIn: false },
  // An admin correction that lowers a baking batch (or removes it).
  correction: { reason: "Adjustment", vendorName: "", stockIn: false },
};

/** Saves a stock history entry (bakery production in, approved loss or correction out). */
export async function recordStockMovement({ kind, location, resolved, costByProduct, notes, reference, session }) {
  const movementKind = MOVEMENT_KINDS[kind] || MOVEMENT_KINDS.production;
  const transRef = reference || `BAKERY-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const products = resolved.map((entry) => ({
    productId: entry.productId,
    quantity: entry.quantity,
    costPrice: toMoney(costByProduct.get(String(entry.sourceProductId)) || 0),
    notes: entry.note || "",
  }));
  const totalCostPrice = toMoney(
    resolved.reduce(
      (sum, entry) => sum + Number(costByProduct.get(String(entry.sourceProductId)) || 0) * Number(entry.unitsAbs || 0),
      0
    )
  );

  const [movement] = await StockMovement.create(
    [
      {
        transRef,
        barcode: transRef,
        reason: movementKind.reason,
        vendorName: movementKind.vendorName,
        fromLocationId: movementKind.stockIn ? null : location._id,
        toLocationId: movementKind.stockIn ? location._id : null,
        status: "Received",
        dateSent: new Date(),
        dateReceived: new Date(),
        products,
        totalCostPrice,
        notes,
      },
    ],
    { session }
  );
  return movement;
}

/**
 * Next number for a day, e.g. BK-20261128-003 (baking) or BB-... (wholesale batch):
 * one after the highest saved so far. A clash with a number saved at the same
 * moment fails on the unique index, and the caller asks again.
 */
export async function nextBatchNumber(Model, code, dayKey) {
  const prefix = `${code}-${dayKey.replace(/-/g, "")}-`;
  const last = await Model.findOne({ batchNumber: { $regex: `^${prefix}` } })
    .sort({ batchNumber: -1 })
    .select("batchNumber")
    .lean();
  const lastNumber = last ? Number.parseInt(String(last.batchNumber).slice(prefix.length), 10) || 0 : 0;
  return `${prefix}${String(lastNumber + 1).padStart(3, "0")}`;
}

const toObjectId = (value) => {
  const id = String(value?._id || value || "");
  return mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : null;
};

export const productionLineKey = (productionId, productId) => `${String(productionId)}:${String(productId)}`;

const emptyUsage = () => ({ sentOut: 0, stillOut: 0, returned: 0, sold: 0, lostPending: 0, lostApproved: 0, used: 0 });

/**
 * What has been taken from baking batches, per batch line ("productionId:productId"):
 *   sentOut   everything sent out at the till (cancelled batch-outs don't count)
 *   stillOut  on batch-outs not closed yet
 *   returned  came back on closed batch-outs (back in stock, so it can go out again)
 *   sold      sold on closed batch-outs
 *   lostPending / lostApproved  losses reported against the baking batch
 *   used      stillOut + sold + lost: what can no longer be sent out
 * Same rules as getProductionUsage() in sales-point-app/src/lib/bakery.js.
 */
export async function getProductionUsage(productionIds, { session } = {}) {
  const ids = [...new Set((productionIds || []).map(String))].map(toObjectId).filter(Boolean);
  const usage = new Map();
  if (!ids.length) return usage;

  const [batches, losses] = await Promise.all([
    BakeryBatch.find({ "items.productionId": { $in: ids }, status: { $ne: "cancelled" } })
      .select("status items.productionId items.productId items.qtyOut items.qtyReturned")
      .session(session || null)
      .lean(),
    BakeryLoss.find({ productionId: { $in: ids }, status: { $in: ["pending", "approved"] } })
      .select("productionId productId qty status")
      .session(session || null)
      .lean(),
  ]);

  const entry = (productionId, productId) => {
    const key = productionLineKey(productionId, productId);
    if (!usage.has(key)) usage.set(key, emptyUsage());
    return usage.get(key);
  };
  const wanted = new Set(ids.map(String));

  for (const batch of batches) {
    for (const item of batch.items || []) {
      if (!item.productionId || !wanted.has(String(item.productionId))) continue;
      const row = entry(item.productionId, item.productId);
      const out = Number(item.qtyOut || 0);
      row.sentOut += out;
      if (batch.status === "out") {
        row.stillOut += out;
      } else {
        const back = Number(item.qtyReturned || 0);
        row.returned += back;
        row.sold += out - back;
      }
    }
  }
  for (const loss of losses) {
    const row = entry(loss.productionId, loss.productId);
    if (loss.status === "approved") row.lostApproved += Number(loss.qty || 0);
    else row.lostPending += Number(loss.qty || 0);
  }
  for (const row of usage.values()) {
    Object.keys(row).forEach((key) => { row[key] = toQty(row[key]); });
    row.used = toQty(row.stillOut + row.sold + row.lostPending + row.lostApproved);
  }
  return usage;
}

/**
 * A baking batch with, per line, what happened to its bread and what is left
 * (lines[].baked / sentOut / stillOut / returned / sold / lost / left) and totals.
 */
export function describeProduction(production, usage) {
  const lines = (production.items || []).map((item) => {
    const row = usage.get(productionLineKey(production._id, item.productId)) || emptyUsage();
    const baked = Number(item.qty || 0);
    return {
      productId: String(item.productId),
      name: item.name,
      unitCost: toMoney(item.unitCost),
      baked: toQty(baked),
      sentOut: row.sentOut,
      stillOut: row.stillOut,
      returned: row.returned,
      sold: row.sold,
      lost: toQty(row.lostPending + row.lostApproved),
      lostPending: row.lostPending,
      left: production.status === "voided" ? 0 : toQty(Math.max(0, baked - row.used)),
      used: row.used,
    };
  });
  const sum = (key) => toQty(lines.reduce((total, line) => total + Number(line[key] || 0), 0));
  return {
    ...production,
    lines,
    usageTotals: {
      baked: sum("baked"),
      sentOut: sum("sentOut"),
      stillOut: sum("stillOut"),
      returned: sum("returned"),
      sold: sum("sold"),
      lost: sum("lost"),
      left: sum("left"),
    },
  };
}
