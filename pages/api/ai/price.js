/**
 * GET /api/ai/price?productId=&regenerate=true
 * A suggested selling price for one product, for the product form. It is only a suggestion: the
 * price changes only if someone applies it and saves the product.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { allowAI, canPriceProducts, sendAIError } from "@/lib/ai/access";
import { priceAdvice } from "@/lib/ai/advice";

// An AI answer can take longer than a request is usually given on Vercel
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ success: false, error: "Method not allowed" });
  if (!allowAI(req, res, canPriceProducts)) return undefined;
  const productId = String(req.query.productId || "");
  if (!mongoose.Types.ObjectId.isValid(productId)) return res.status(400).json({ success: false, error: "Choose a product." });
  try {
    await mongooseConnect();
    const result = await priceAdvice(productId, req.query.regenerate === "true");
    return res.status(200).json({ success: Boolean(result.recommendation), ...result });
  } catch (error) {
    return sendAIError(res, error, "suggest a price");
  }
}
