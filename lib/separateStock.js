/**
 * Turning on a stock of its own for each location (see lib/locationStock), and what each one has.
 *
 * The stock in the system when it is turned on goes to the Warehouse, except for products that only
 * another location sells: theirs goes there. Each location is then counted with a stock take.
 */
import mongoose from "mongoose";
import Product from "@/models/Product";
import StockSnapshot from "@/models/StockSnapshot";
import StockTake from "@/models/StockTake";
import Store from "@/models/Store";
import { hasNoLocation, isProductAt } from "@/lib/locationScope";
import { isUnitOfPack, loadStockRules, stockAt } from "@/lib/locationStock";

/** Something the person can put right. */
export class SeparateStockError extends Error {}

/** Products with a stock of their own: not rooms, nor singles that come out of a pack. */
async function stockedProducts(session) {
  const products = await Product.find({ productType: { $ne: "room" } })
    .select("name barcode quantity stockByLocation locations isArchived isStockManaged isChildProduct parentProduct packType qtyPerPack")
    .sort({ name: 1 })
    .session(session || null)
    .lean();
  return products.filter((product) => !isUnitOfPack(product));
}

/** Where a product's stock goes when separate stock is turned on. */
function startingPlace(product, rules) {
  const main = rules.locations.find((location) => location._id === rules.mainId);
  if (hasNoLocation(product) || isProductAt(product, main)) return rules.mainId;
  return rules.locations.find((location) => location.isActive && isProductAt(product, location))?._id || rules.mainId;
}

/** Counts started on the shared figure and not applied yet: they would be wrong afterwards. */
async function waitingCounts(session) {
  return StockTake.find({ status: { $ne: "cancelled" }, adjustmentApplied: { $ne: true }, items: { $elemMatch: { countedQty: { $ne: null } } } })
    .select("reference title locationName status")
    .session(session || null)
    .lean();
}

/** What each location has now or, before it is turned on, what each would start with. */
export async function stockByLocation() {
  const [rules, products, waiting] = await Promise.all([loadStockRules(Store), stockedProducts(), waitingCounts()]);
  const store = await Store.findOne({ "locations.0": { $exists: true } }).select("separateStock").lean();
  return {
    separate: rules.separate,
    since: rules.since,
    by: rules.separate ? store?.separateStock?.by || "" : "",
    mainId: rules.mainId,
    locations: rules.locations,
    waitingCounts: rules.separate ? [] : waiting,
    products: products
      .filter((product) => !product.isArchived && product.isStockManaged !== false)
      .map((product) => {
        const startsAt = startingPlace(product, rules);
        return {
          _id: product._id,
          name: product.name,
          barcode: product.barcode || "",
          pack: product.packType === "pack" && product.qtyPerPack > 1 ? product.qtyPerPack : 0,
          total: stockAt(product, rules),
          at: Object.fromEntries(
            rules.locations.map(({ _id }) => [_id, rules.separate ? stockAt(product, rules, _id) : _id === startsAt ? Number(product.quantity) || 0 : 0])
          ),
          soldAt: rules.locations.filter((location) => isProductAt(product, location)).map((location) => location._id),
        };
      }),
  };
}

async function together(work) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

const saveSnapshot = (action, by, products, session) =>
  StockSnapshot.create(
    [{ action, by, products: products.map(({ _id, name, quantity, stockByLocation: parts }) => ({ productId: _id, name, quantity, stockByLocation: parts })) }],
    { session }
  );

export async function turnOnSeparateStock(by) {
  await together(async (session) => {
    const rules = await loadStockRules(Store, { session });
    if (rules.separate) throw new SeparateStockError("Each location already has its own stock.");
    if (!rules.mainId || rules.locations.length < 2) throw new SeparateStockError("Add the Warehouse and the Hotel in Setup first.");
    const waiting = await waitingCounts(session);
    if (waiting.length > 0) throw new SeparateStockError(`Apply or cancel these stock takes first: ${waiting.map((count) => count.reference).join(", ")}.`);

    const products = await stockedProducts(session);
    await saveSnapshot("on", by, products, session);
    // Nothing left from a time it was on before
    await Product.updateMany({ stockByLocation: { $exists: true } }, { $unset: { stockByLocation: "" } }, { session });
    for (const location of rules.locations.filter(({ _id }) => _id !== rules.mainId)) {
      const ids = products.filter((product) => startingPlace(product, rules) === location._id).map((product) => product._id);
      if (ids.length === 0) continue;
      await Product.updateMany({ _id: { $in: ids } }, [{ $set: { stockByLocation: { [location._id]: { $ifNull: ["$quantity", 0] } } } }], { session });
    }
    await Store.updateOne(
      { "locations.0": { $exists: true } },
      { $set: { separateStock: { since: new Date(), mainLocationId: rules.mainId, by } } },
      { session }
    );
  });
}

/** Every location shares the business's total again. What each had is kept in the snapshot only. */
export async function turnOffSeparateStock(by) {
  await together(async (session) => {
    const rules = await loadStockRules(Store, { session });
    if (!rules.separate) throw new SeparateStockError("Separate stock is already off.");
    await saveSnapshot("off", by, await stockedProducts(session), session);
    await Store.updateOne({ "locations.0": { $exists: true } }, { $unset: { separateStock: "" } }, { session });
  });
}
