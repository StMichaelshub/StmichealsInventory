/**
 * A business summary written by the AI for one period, kept so the same period isn't sent to the AI
 * again while its figures are unchanged (a free key's allowance runs out quickly otherwise).
 *
 * One per period and set of sections: a summary written from figures a reader may not see is never
 * shown to them (lib/ai/sections).
 */
import mongoose, { Schema, models } from "mongoose";

const AIInsightSchema = new Schema(
  {
    // today | yesterday | week | lastWeek | month | lastMonth | last30
    period: { type: String, required: true },
    // The days it covers, e.g. "2026-12-01 to 2026-12-25"
    from: { type: String, required: true },
    to: { type: String, required: true },
    // The sections it was written from, e.g. "bakery,credit,sales" (lib/ai/sections sectionsKey)
    sections: { type: String, default: "" },
    label: { type: String, default: "" },
    // Fingerprint of the figures it was written from
    hash: { type: String, required: true },
    summary: { type: String, default: "" },
    highlights: { type: [String], default: [] },
    risks: { type: [String], default: [] },
    opportunities: { type: [String], default: [] },
    recommendations: { type: [String], default: [] },
    healthScore: { type: Number, default: 0, min: 0, max: 100 },
    provider: { type: String, default: "" },
    model: { type: String, default: "" },
    executionTimeMs: { type: Number, default: 0 },
    generatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

AIInsightSchema.index({ from: 1, to: 1, sections: 1 }, { unique: true });

export default models.AIInsight || mongoose.model("AIInsight", AIInsightSchema);
