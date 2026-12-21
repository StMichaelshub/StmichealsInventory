/**
 * POST /api/products/assign-location  { ids: [productId], scope: "warehouse" | "hotel" }
 * Puts products on the Warehouse or Hotel list (and that location's till). It only adds the location;
 * a product stays anywhere else it is sold.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { requireStaffAuth } from "@/lib/auth-middleware";
import { pickScopeLocation } from "@/lib/locationScope";
import Product from "@/models/Product";
import Store from "@/models/Store";

export default async function handler(req, res) {
  const authError = requireStaffAuth(req, res);
  if (authError) return authError;
  if (req.method !== "POST") return res.status(405).json({ success: false, message: "Method not allowed" });

  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).filter((id) => mongoose.Types.ObjectId.isValid(String(id))).slice(0, 1000);
  if (ids.length === 0) return res.status(400).json({ success: false, message: "Choose at least one product." });

  try {
    await mongooseConnect();
    const store = await Store.findOne({ "locations.0": { $exists: true } }).select("locations._id locations.name locations.publicSite").lean();
    const location = pickScopeLocation(store?.locations, req.body?.scope);
    if (!location) return res.status(400).json({ success: false, message: "That location isn't in Setup." });
    // Units sold from a pack go wherever the pack goes
    const result = await Product.updateMany(
      { $or: [{ _id: { $in: ids } }, { parentProduct: { $in: ids }, isChildProduct: true }] },
      { $addToSet: { locations: location.name } }
    );
    return res.status(200).json({ success: true, changed: result.modifiedCount, location: location.name });
  } catch (error) {
    console.error("Assign location error:", error);
    return res.status(500).json({ success: false, message: "The products could not be moved. Please try again." });
  }
}
