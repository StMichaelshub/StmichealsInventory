/** Which location's tills show a customer. */
import Store from "@/models/Store";

/** The id of a location that exists, or null, which means every location. */
export async function findLocationId(id) {
  if (!id) return null;
  const store = await Store.findOne({ "locations.0": { $exists: true } }).select("locations._id").lean();
  return (store?.locations || []).find((location) => String(location._id) === String(id))?._id || null;
}
