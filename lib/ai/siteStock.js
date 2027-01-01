/**
 * Stock and sales at each location (Warehouse, Hotel...), for the AI's restock and product advice.
 *
 * Once an admin has given each location its own stock (lib/locationStock), that is what is used.
 *
 * Until then a product has one stock figure for the whole business, kept right by sales, deliveries
 * and stock takes, and where that stock is comes from the records:
 *   - at one location only (its own, and nowhere else has received any): all of it is there;
 *   - at more than one: divided by what each received, sent on and sold. Stock takes and opening
 *     stock don't say where they were counted, so whatever the records don't explain is put at the
 *     main location, where goods arrive, and the split is marked as an estimate.
 * The parts always add up to the product's own stock figure.
 */
import Product from "@/models/Product";
import StockMovement from "@/models/StockMovement";
import Store from "@/models/Store";
import Transaction from "@/models/Transactions";
import { getBakeryCategories } from "@/lib/bakery";
import { isProductAt, pickScopeLocation } from "@/lib/locationScope";
import { priceAt, stockAt, stockRulesOf } from "@/lib/locationStock";

const DAY_MS = 86400000;
const token = (value) => String(value || "").trim().toLowerCase();
const isOnline = (name) => ["", "online"].includes(token(name));

// Stock is never counted twice: a unit sold out of a pack takes its stock from the pack
export const isDerivedChild = (product) => Boolean(product?.isChildProduct && product.parentProduct && product.packType !== "pack");

/**
 * The locations in use: [{ _id, name, isMain, isHotel }].
 * The main one is the Warehouse: it runs the bakery and sends out the website's orders.
 */
export async function getSites() {
  const store = await Store.findOne({ "locations.0": { $exists: true } })
    .select("locations._id locations.name locations.isActive locations.publicSite")
    .lean();
  const all = (store?.locations || []).filter((location) => location?._id && location.name);
  const active = all.filter((location) => location.isActive !== false);
  const mainId = String(pickScopeLocation(active, "warehouse")?._id || active[0]?._id || "");
  const hotelId = String(pickScopeLocation(active, "hotel")?._id || "");
  return active.map((location) => ({
    _id: location._id,
    name: String(location.name).trim(),
    isMain: String(location._id) === mainId,
    isHotel: String(location._id) === hotelId,
  }));
}

/**
 * A database condition for the records of one location: saved by its id, by its name, or both.
 * Sales from the website carry no location ("online") and belong to the main one.
 */
export function atSite(site, { id = "locationId", name = "location", withOnline = false } = {}) {
  const exactly = new RegExp(`^\\s*${String(site.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");
  const conditions = [{ [id]: site._id }, { [name]: exactly }];
  if (withOnline && site.isMain) conditions.push({ [id]: null, [name]: { $in: [null, "", /^\s*online\s*$/i] } });
  return { $or: conditions };
}

/** Which site a saved record belongs to, or null when it names one that isn't in use. */
function siteOf(sites, id, name) {
  const byId = id ? sites.find((site) => String(site._id) === String(id)) : null;
  if (byId) return byId;
  const byName = sites.find((site) => token(site.name) === token(name));
  if (byName) return byName;
  return !id && isOnline(name) ? sites.find((site) => site.isMain) || null : null;
}

/**
 * Divides a product's stock between the sites that hold it. `recorded` is what the records say each
 * has (it can be negative). Returns { parts: Map(site id -> stock), estimated }.
 */
export function splitStock(total, recorded, siteIds, mainId) {
  const stock = Math.max(0, Number(total) || 0);
  if (siteIds.length <= 1) return { parts: new Map(siteIds.map((id) => [id, stock])), estimated: false };
  const parts = new Map(siteIds.map((id) => [id, Math.max(0, Number(recorded.get(id)) || 0)]));
  const sum = [...parts.values()].reduce((all, part) => all + part, 0);
  if (sum > stock) {
    for (const [id, part] of parts) parts.set(id, (part * stock) / sum);
  } else {
    const rest = siteIds.includes(mainId) ? mainId : siteIds[0];
    parts.set(rest, parts.get(rest) + (stock - sum));
  }
  return { parts, estimated: Math.abs(sum - stock) >= 1 };
}

const add = (map, key, siteId, amount) => {
  if (!map.has(key)) map.set(key, new Map());
  const row = map.get(key);
  row.set(siteId, (row.get(siteId) || 0) + amount);
};

/**
 * Stock-managed products that are bought in (not rooms, not units of a pack, not bread baked here),
 * with where each is, how much is there and how it sells there.
 */
export async function loadSiteStock({ salesDays, lookBackDays }) {
  const now = Date.now();
  const [sites, rules, bakery, all] = await Promise.all([
    getSites(),
    Store.findOne({ "locations.0": { $exists: true } }).lean().then(stockRulesOf),
    getBakeryCategories(),
    // Products saved before "stock managed" existed don't have it set: only a product switched off is left out
    Product.find({ isArchived: { $ne: true }, isStockManaged: { $ne: false }, productType: { $ne: "room" } })
      .select("name quantity stockByLocation costPrice salePriceIncTax hotelPrice productType taxRate minStock maxStock locations category createdAt isChildProduct parentProduct packType qtyPerPack")
      .lean(),
  ]);
  const main = sites.find((site) => site.isMain) || null;
  const mainId = main ? String(main._id) : "";
  const baked = new Set(bakery.values.map(String));
  const byId = new Map(all.map((product) => [String(product._id), product]));
  const products = all.filter((product) => !isDerivedChild(product) && !baked.has(String(product.category || "")));

  // The product whose stock a line uses, and how much of it: units from a pack use part of the pack
  const stockLine = (productId, quantity) => {
    const product = byId.get(String(productId || ""));
    if (!product) return null;
    if (!isDerivedChild(product)) return { key: String(product._id), quantity };
    const parent = byId.get(String(product.parentProduct));
    return parent ? { key: String(parent._id), quantity: quantity / (Number(parent.qtyPerPack) || 1) } : null;
  };

  const [movements, recentSales] = await Promise.all([
    // Only needed to work out where the stock is
    rules.separate ? [] : StockMovement.find({ status: "Received" }).select("fromLocationId toLocationId reason products.productId products.quantity").lean(),
    Transaction.aggregate([
      { $match: { status: { $in: ["completed", "credit"] }, subStatus: { $ne: "void" }, createdAt: { $gte: new Date(now - lookBackDays * DAY_MS) } } },
      { $unwind: "$items" },
      {
        $group: {
          _id: { product: "$items.productId", locationId: "$locationId", location: "$location" },
          units: { $sum: { $cond: [{ $gte: ["$createdAt", new Date(now - salesDays * DAY_MS)] }, { $ifNull: ["$items.qty", "$items.quantity"] }, 0] } },
          lastSold: { $max: "$createdAt" },
        },
      },
    ]),
  ]);

  // What the records say each site has, and which sites have ever received the product
  const recorded = new Map();
  const received = new Map();
  for (const movement of movements) {
    const from = siteOf(sites, movement.fromLocationId, null);
    const to = siteOf(sites, movement.toLocationId, null);
    const fromId = movement.fromLocationId && from ? String(from._id) : "";
    const toId = movement.toLocationId && to ? String(to._id) : "";
    for (const item of movement.products || []) {
      const line = stockLine(item.productId, Number(item.quantity) || 0);
      if (!line || !(line.quantity > 0)) continue;
      if (["Restock", "Transfer"].includes(movement.reason) && toId) {
        add(recorded, line.key, toId, line.quantity);
        add(received, line.key, toId, line.quantity);
      }
      if (movement.reason !== "Restock" && fromId) add(recorded, line.key, fromId, -line.quantity);
    }
  }

  const candidates = new Map();
  for (const product of products) {
    const key = String(product._id);
    const ids = new Set(sites.filter((site) => isProductAt(product, site) || (rules.separate && stockAt(product, rules, site._id) > 0)).map((site) => String(site._id)));
    for (const id of received.get(key)?.keys() || []) ids.add(id);
    candidates.set(key, [...ids]);
  }

  // Only a product at more than one site needs its whole sales history to divide its stock
  const shared = new Set((rules.separate ? [] : [...candidates]).filter(([, ids]) => ids.length > 1).map(([key]) => key));
  if (shared.size) {
    const ids = all.filter((product) => shared.has(String(product._id)) || (isDerivedChild(product) && shared.has(String(product.parentProduct)))).map((product) => product._id);
    const history = await Transaction.aggregate([
      // A refund turns its sale into a refund and puts the stock back, so it leaves nothing to count
      { $match: { status: { $in: ["completed", "credit"] }, subStatus: { $ne: "void" }, "items.productId": { $in: ids } } },
      { $unwind: "$items" },
      { $match: { "items.productId": { $in: ids } } },
      { $group: { _id: { product: "$items.productId", locationId: "$locationId", location: "$location" }, units: { $sum: { $ifNull: ["$items.qty", "$items.quantity"] } } } },
    ]);
    for (const row of history) {
      const line = stockLine(row._id.product, Number(row.units) || 0);
      const site = siteOf(sites, row._id.locationId, row._id.location);
      if (line && site) add(recorded, line.key, String(site._id), -line.quantity);
    }
  }

  const stock = new Map();
  for (const product of products) {
    const key = String(product._id);
    const records = recorded.get(key) || new Map();
    let ids = candidates.get(key);
    if (rules.separate) {
      if (!ids.length) ids = [mainId];
      stock.set(key, { ids, parts: new Map(ids.map((id) => [id, Math.max(0, stockAt(product, rules, id))])), estimated: false });
      continue;
    }
    // Somewhere it isn't sold counts only while the records still put some there
    if (ids.length > 1) {
      const kept = ids.filter((id) => (records.get(id) || 0) > 0 || sites.some((site) => String(site._id) === id && isProductAt(product, site)));
      ids = kept.length ? kept : [mainId];
    }
    // Not given a location yet: with the goods that arrive
    if (!ids.length) ids = [mainId];
    stock.set(key, { ids, ...splitStock(product.quantity, records, ids, mainId) });
  }

  // A product at one site takes every sale from there; at more than one, each site has its own
  const sold = new Map();
  for (const row of recentSales) {
    const line = stockLine(row._id.product, Number(row.units) || 0);
    const place = line && stock.get(line.key);
    if (!place) continue;
    const site = siteOf(sites, row._id.locationId, row._id.location);
    const siteId = place.ids.length === 1 || !site || !place.ids.includes(String(site._id)) ? (place.ids.includes(mainId) ? mainId : place.ids[0]) : String(site._id);
    if (!sold.has(line.key)) sold.set(line.key, new Map());
    const entry = sold.get(line.key).get(siteId) || { units: 0, lastSold: null };
    entry.units += line.quantity;
    if (!entry.lastSold || row.lastSold > entry.lastSold) entry.lastSold = row.lastSold;
    sold.get(line.key).set(siteId, entry);
  }

  const names = new Map(sites.map((site) => [String(site._id), site.name]));
  return {
    products,
    /** Ids of the sites that hold or sell a product. */
    sitesOf: (product) => stock.get(String(product._id))?.ids || [],
    siteName: (siteId) => names.get(String(siteId)) || "",
    stockAt: (product, siteId) => stock.get(String(product._id))?.parts.get(String(siteId)) || 0,
    /** What it sells for there. */
    priceAt: (product, siteId) => priceAt(product, rules, siteId),
    isEstimate: (product) => Boolean(stock.get(String(product._id))?.estimated),
    /** { units (in the sales window), lastSold } */
    soldAt: (product, siteId) => sold.get(String(product._id))?.get(String(siteId)) || { units: 0, lastSold: null },
  };
}
