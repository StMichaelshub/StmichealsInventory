/**
 * GET /api/bakery/products
 *
 * The product list for the bakery forms: the products in the Pastry category (and
 * categories under it) that aren't archived, with cost price (bakery wholesale is
 * at cost), stock, category name, and whether the Warehouse till already sells
 * them. `recentIds` are the products baked in the last 60 days, so the usual
 * bread is one tap away.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware } from "@/lib/auth-middleware";
import Product from "@/models/Product";
import Store from "@/models/Store";
import { loadStockRules, stockAt } from "@/lib/locationStock";
import { Category } from "@/models/Category";
import { BakeryProduction } from "@/models/Bakery";
import { addDaysToDateKey, getTodayDateKey } from "@/lib/dateFilter";
import {
  BAKERY_CATEGORY_LABEL,
  NO_BAKERY_CATEGORY_MESSAGE,
  getBakeryCategories,
  getBakeryLocation,
  isProductAtLocation,
  toMoney,
} from "@/lib/bakery";

const MAX_PRODUCTS = 3000;

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (req.method !== "GET") return res.status(405).json({ success: false, message: "Method not allowed" });

  try {
    await mongooseConnect();
    const [location, bakeryCategories] = await Promise.all([getBakeryLocation(), getBakeryCategories()]);
    if (!bakeryCategories.ids.length) {
      return res.status(200).json({
        success: true,
        location: location ? { _id: location._id, name: location.name } : null,
        categoryLabel: BAKERY_CATEGORY_LABEL,
        message: NO_BAKERY_CATEGORY_MESSAGE,
        products: [],
        recentIds: [],
      });
    }

    const [products, categories, recentIds] = await Promise.all([
      Product.find({ isArchived: { $ne: true }, productType: { $ne: "room" }, category: { $in: bakeryCategories.values } })
        .select("_id name barcode costPrice quantity stockByLocation category locations")
        .sort({ name: 1 })
        .limit(MAX_PRODUCTS)
        .lean(),
      Category.find({ _id: { $in: bakeryCategories.ids } }).select("_id name").lean(),
      location
        ? BakeryProduction.distinct("items.productId", {
            locationId: location._id,
            dayKey: { $gte: addDaysToDateKey(getTodayDateKey(), -60) },
            status: { $ne: "voided" },
          })
        : [],
    ]);

    const rules = await loadStockRules(Store);
    const categoryNames = new Map(categories.map((category) => [String(category._id), String(category.name || "").trim()]));
    const tillCategories = new Set(location?.categoryIds || []);

    const list = products.map((product) => {
      const categoryId = String(product.category || "");
      const categoryOnTill = mongoose.Types.ObjectId.isValid(categoryId) && tillCategories.has(categoryId);
      return {
        _id: String(product._id),
        name: product.name,
        barcode: product.barcode || "",
        costPrice: toMoney(product.costPrice),
        quantity: stockAt(product, rules, location?._id),
        category: categoryNames.get(categoryId) || categoryId.trim(),
        onTill: Boolean(location) && isProductAtLocation(product, location) && categoryOnTill,
      };
    });

    return res.status(200).json({
      success: true,
      location: location ? { _id: location._id, name: location.name } : null,
      categoryLabel: BAKERY_CATEGORY_LABEL,
      message: list.length ? "" : `No products in the ${BAKERY_CATEGORY_LABEL} category yet. Add them in Products.`,
      products: list,
      recentIds: recentIds.map(String),
    });
  } catch (error) {
    console.error("Bakery products error:", error);
    return res.status(500).json({ success: false, message: "Could not load products." });
  }
}
