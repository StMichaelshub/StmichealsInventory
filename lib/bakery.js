/**
 * Server helpers for the Bakery page.
 */
import mongoose from "mongoose";
import Product from "@/models/Product";
import Store from "@/models/Store";
import { StockMovement } from "@/models/StockMovement";
import { BakeryBatch } from "@/models/Bakery";
import { deriveChildQty } from "@/lib/syncPackQty";
import { getTodayDateKey } from "@/lib/dateFilter";

export const BAKERY_SALES_CHANNEL = "BAKERY_BATCH";
export const BAKERY_TENDER_NAME = "Bakery batch";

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

/**
 * Checks product lines from the page and loads name, cost and category.
 * Lines for the same product are added together.
 * Returns { items } or { error }.
 */
export async function loadProductLines(lines, { qtyField = "qty" } = {}) {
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
 * the same as till sales do.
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

/** Saves a stock history entry (bakery production in, approved loss out). */
export async function recordStockMovement({ kind, location, resolved, costByProduct, notes, session }) {
  const transRef = `BAKERY-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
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
        reason: kind === "loss" ? "Operational Loss" : "Restock",
        vendorName: kind === "loss" ? "" : "Bakery production",
        fromLocationId: kind === "loss" ? location._id : null,
        toLocationId: kind === "loss" ? null : location._id,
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

export function summarizeBatch(items) {
  const valueOut = toMoney(items.reduce((sum, item) => sum + item.qtyOut * item.unitCost, 0));
  const valueReturned = toMoney(items.reduce((sum, item) => sum + Number(item.qtyReturned || 0) * item.unitCost, 0));
  return { valueOut, valueReturned, valueSold: toMoney(valueOut - valueReturned) };
}

/** Next batch number for a day, e.g. BB-20261128-003. `attempt` skips ahead after a clash. */
export async function nextBatchNumber(dayKey, attempt = 0) {
  const prefix = `BB-${dayKey.replace(/-/g, "")}-`;
  const count = await BakeryBatch.countDocuments({ batchNumber: { $regex: `^${prefix}` } });
  return `${prefix}${String(count + 1 + attempt).padStart(3, "0")}`;
}
