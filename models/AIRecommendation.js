/**
 * Advice from the AI that a manager reviews: approve, reject, or mark as done. Nothing in the
 * business is changed by it; it is a record of what was suggested and what was decided.
 *
 * One per kind and location (per product, for prices): generating it again replaces the waiting one.
 */
import mongoose, { Schema, models } from "mongoose";

export const RECOMMENDATION_TYPES = ["business", "restock", "products", "bakery", "hotel", "pricing"];

const AIRecommendationSchema = new Schema(
  {
    recommendationType: { type: String, required: true, enum: RECOMMENDATION_TYPES, index: true },
    // The location it is about (a store location's id). None for a price suggestion
    locationId: { type: Schema.Types.ObjectId, default: null, index: true },
    locationName: { type: String, default: "" },
    // The product, for a price suggestion
    entityId: { type: Schema.Types.ObjectId, default: null },
    entityName: { type: String, default: "" },
    // Fingerprint of the figures it was written from
    hash: { type: String, required: true },
    title: { type: String, default: "" },
    summary: { type: String, default: "" },
    priority: { type: String, enum: ["critical", "high", "medium", "low"], default: "medium" },
    confidence: { type: Number, default: 0, min: 0, max: 100 },
    // Everything the AI returned, and the worked-out figures shown beside it
    data: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ["pending", "approved", "rejected", "implemented"], default: "pending", index: true },
    decidedBy: { type: String, default: "" },
    decidedAt: { type: Date, default: null },
    rejectedReason: { type: String, default: "" },
    implementedAt: { type: Date, default: null },
    provider: { type: String, default: "" },
    model: { type: String, default: "" },
    generatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

AIRecommendationSchema.index({ recommendationType: 1, entityId: 1, generatedAt: -1 });

export default models.AIRecommendation || mongoose.model("AIRecommendation", AIRecommendationSchema);
