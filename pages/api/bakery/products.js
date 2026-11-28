/**
 * GET /api/bakery/products?locationId=...&search=...
 *
 * Products for the bakery forms, with cost price (batches are sold at cost) and
 * stock. With no search it returns the products this location's bakery used in
 * the last 60 days, so the usual bread is one tap away.
 */
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware } from "@/lib/auth-middleware";
import Product from "@/models/Product";
import { BakeryBatch, BakeryProduction } from "@/models/Bakery";
import { addDaysToDateKey, getTodayDateKey } from "@/lib/dateFilter";
import { findLocation } from "@/lib/bakery";

const FIELDS = "_id name costPrice salePriceIncTax quantity category packType isChildProduct locations";

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (req.method !== "GET") return res.status(405).json({ success: false, message: "Method not allowed" });

  try {
    await mongooseConnect();
    const location = await findLocation(req.query.locationId);
    const search = String(req.query.search || "").trim().slice(0, 60);

    const base = { isArchived: { $ne: true }, productType: { $ne: "room" } };
    const atLocation = location
      ? { $or: [{ locations: location.name }, { locations: { $size: 0 } }, { locations: { $exists: false } }] }
      : {};

    let products = [];
    if (search) {
      const pattern = { $regex: escapeRegex(search), $options: "i" };
      products = await Product.find({ ...base, ...atLocation, $and: [{ $or: [{ name: pattern }, { barcode: pattern }] }] })
        .select(FIELDS)
        .sort({ name: 1 })
        .limit(25)
        .lean();
    }

    let recent = [];
    if (location) {
      const since = addDaysToDateKey(getTodayDateKey(), -60);
      const filter = { locationId: location._id, dayKey: { $gte: since } };
      const [baked, sent] = await Promise.all([
        BakeryProduction.distinct("items.productId", filter),
        BakeryBatch.distinct("items.productId", filter),
      ]);
      const ids = [...new Set([...baked, ...sent].map(String))];
      if (ids.length) {
        recent = await Product.find({ ...base, _id: { $in: ids } }).select(FIELDS).sort({ name: 1 }).lean();
      }
    }

    return res.status(200).json({ success: true, products, recent });
  } catch (error) {
    console.error("Bakery products error:", error);
    return res.status(500).json({ success: false, message: "Could not load products." });
  }
}
