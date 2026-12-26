/**
 * GET /api/ai/summary?period=today|yesterday|week|lastWeek|month|lastMonth|last30&regenerate=true&quick=true&figures=only
 * The period's figures and the AI's write-up of them (lib/ai/summary), from only the sections the
 * person may see. The figures come back even when no AI is available, with `error` saying why there
 * is no write-up. quick (the dashboard's card) skips the figures while a recent write-up is saved;
 * figures=only is its "View more": the figures without asking the AI.
 */
import { mongooseConnect } from "@/lib/mongodb";
import { allowAI, canSeeBusiness, sendAIError } from "@/lib/ai/access";
import { sectionsFor } from "@/lib/ai/sections";
import { getBusinessSummary, getSummaryFigures } from "@/lib/ai/summary";
import { PERIOD_LABELS } from "@/lib/periods";

// An AI answer can take longer than a request is usually given on Vercel
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ success: false, error: "Method not allowed" });
  if (!allowAI(req, res, canSeeBusiness)) return undefined;
  const period = PERIOD_LABELS[req.query.period] ? req.query.period : "month";
  try {
    await mongooseConnect();
    const sections = sectionsFor(req.user);
    const result =
      req.query.figures === "only"
        ? await getSummaryFigures(period, sections)
        : await getBusinessSummary(period, { regenerate: req.query.regenerate === "true", quick: req.query.quick === "true", sections });
    return res.status(200).json({ success: true, period, ...result });
  } catch (error) {
    return sendAIError(res, error, "build the summary");
  }
}
