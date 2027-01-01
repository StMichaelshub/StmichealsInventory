/**
 * Moves product stock by what a stock take found.
 *
 * Stock changes by the difference (counted less what the system held then), never straight to the
 * counted figure, so sales and deliveries since the count are kept. The exception is a product that
 * was zeroed: it ends at exactly 0.
 */
import Product from "@/models/Product";
import { groupByProduct, isCounted, tidyQuantity } from "@/lib/stockTakeCounts";
import { stockPlaceOfCount } from "@/lib/stockTakeServer";
import { stockAt, stockChange } from "@/lib/locationStock";

/** What the counts say about each product's stock. A product whose main line is not counted is left alone. */
export function stockChangesFromCounts(stockTake, onlyProductIds = null) {
  const wanted = onlyProductIds && new Set(onlyProductIds.map(String));
  const changes = [];
  for (const { productId, main, units, lines } of groupByProduct(stockTake.items)) {
    if (wanted && !wanted.has(productId)) continue;
    if (!isCounted(main)) continue;
    const size = Math.max(1, Number(units?.qtyPerPack) || 1);
    const counted = Number(main.countedQty) + (Number(units?.countedQty) || 0) / size;
    changes.push({
      productId,
      difference: tidyQuantity(counted - (Number(main.systemQty) || 0)),
      costPrice: Number(main.costPrice) || 0,
      zeroed: lines.filter(isCounted).every((line) => line.zeroed),
    });
  }
  return changes;
}

const recordOf = ({ productId, costPrice }, quantity) => ({
  productId,
  quantity,
  value: Math.round(quantity * costPrice * 100) / 100,
});

/**
 * Moves the stock of the location counted to match the counts, less whatever this stock take has moved already, and brings the
 * singles made from each pack in line. Runs inside the stock take's own transaction.
 * @returns {Promise<number>} how many products changed
 */
export async function applyCountsToStock(stockTake, session, onlyProductIds = null) {
  const changes = stockChangesFromCounts(stockTake, onlyProductIds);
  const ids = changes.map((change) => change.productId);
  const products = await Product.find({ _id: { $in: ids } }).select("quantity stockByLocation qtyPerPack").session(session).lean();
  const children = await Product.find({ parentProduct: { $in: ids }, isChildProduct: true, packType: { $ne: "pack" } })
    .select("quantity parentProduct")
    .session(session)
    .lean();
  const liveById = new Map(products.map((product) => [String(product._id), product]));
  const applied = new Map((stockTake.appliedAdjustments || []).map((entry) => [String(entry.productId), entry]));
  const { rules, locationId } = await stockPlaceOfCount(stockTake, session);
  const setQuantity = (_id, quantity, more) => ({ updateOne: { filter: { _id }, update: { $set: { quantity, ...more } } } });

  const writes = [];
  const totalById = new Map();
  for (const change of changes) {
    const product = liveById.get(change.productId);
    if (!product) continue; // deleted since
    const total = Number(product.quantity) || 0;
    const live = stockAt(product, rules, locationId);
    const already = Number(applied.get(change.productId)?.quantity) || 0;
    const next = change.zeroed ? 0 : tidyQuantity(live + change.difference - already);
    // The business has more or less by what this location does
    const nextTotal = tidyQuantity(total + next - live);
    totalById.set(change.productId, nextTotal);
    if (next !== live) {
      const own = Object.keys(stockChange(rules, locationId, 0)).filter((field) => field !== "quantity");
      writes.push(setQuantity(product._id, nextTotal, Object.fromEntries(own.map((field) => [field, next]))));
    }
    applied.set(change.productId, recordOf(change, change.zeroed ? tidyQuantity(already - live) : change.difference));
  }
  const changed = writes.length;

  for (const child of children) {
    const parentId = String(child.parentProduct);
    if (!totalById.has(parentId)) continue;
    const quantity = tidyQuantity(totalById.get(parentId) * (Number(liveById.get(parentId).qtyPerPack) || 1));
    if (quantity !== child.quantity) writes.push(setQuantity(child._id, quantity));
  }

  if (writes.length > 0) await Product.bulkWrite(writes, { session });
  stockTake.appliedAdjustments = [...applied.values()].filter((entry) => entry.quantity !== 0);
  stockTake.adjustmentApplied = true;
  stockTake.adjustedAt = new Date();
  return changed;
}

/**
 * A stock take applied before these records were kept has no list of what it changed. Its counts have
 * not moved since, so they still say what that was. Call this before changing them.
 */
export function rememberAppliedChanges(stockTake) {
  if (!stockTake.adjustmentApplied || stockTake.appliedAdjustments?.length > 0) return;
  stockTake.appliedAdjustments = stockChangesFromCounts(stockTake)
    .filter((change) => change.difference !== 0)
    .map((change) => recordOf(change, change.difference));
}
