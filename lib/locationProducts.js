import Product from "@/models/Product";
import { isProductAt } from "@/lib/locationScope";

/**
 * Puts products on a location's list, so its till sells them. It only adds: a product stays anywhere
 * else it is sold. Singles sold from a pack go wherever the pack goes.
 * @returns {Promise<number>} how many products were not on the list before
 */
export async function listProductsAt(ids, rules, locationId) {
  const location = rules.locations.find((entry) => entry._id === String(locationId));
  if (!location || ids.length === 0) return 0;
  const products = await Product.find({ $or: [{ _id: { $in: ids } }, { parentProduct: { $in: ids }, isChildProduct: true }] })
    .select("locations")
    .lean();
  const missing = products.filter((product) => !isProductAt(product, location)).map((product) => product._id);
  if (missing.length === 0) return 0;
  const result = await Product.updateMany({ _id: { $in: missing } }, { $addToSet: { locations: location.name } });
  return result.modifiedCount;
}
