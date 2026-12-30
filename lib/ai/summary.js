/**
 * A short AI write-up of a period: what happened, what went well, the risks and what to do.
 *
 * The figures are worked out first (lib/ai/businessFacts); the AI only writes about them. A write-up
 * is kept for half an hour whatever changes, and for a day while the figures stay the same.
 *
 * It is written only from the sections the reader may see (lib/ai/sections), and saved per set of
 * sections: someone without the expenses never reads a write-up that mentions them.
 */
import AIInsight from "@/models/AIInsight";
import { buildPeriodFigures } from "@/lib/ai/businessFacts";
import { generateAIText } from "@/lib/ai/provider";
import { asPercent, asTexts, BUSINESS_RULES, fingerprint, isFresh } from "@/lib/ai/rules";
import { SECTIONS, sectionsKey } from "@/lib/ai/sections";
import { getPeriodDays } from "@/lib/periods";

const MIN_REFRESH_MS = 30 * 60 * 1000;

const SUMMARY_PROMPT = `You are a business analyst writing for the owner of St Michael's Hub.
Write a short, practical summary of the figures below. Lead with what matters most; don't restate every number.

${BUSINESS_RULES}

Respond with JSON only:
{
  "summary": "2-3 sentences on how the period went",
  "highlights": ["up to 4 things that went well"],
  "risks": ["up to 4 problems or risks, most serious first"],
  "opportunities": ["up to 3"],
  "recommendations": ["up to 4 specific actions, most important first"],
  "healthScore": 0-100
}

FIGURES:
`;

const shape = (doc) => ({
  summary: doc.summary,
  highlights: doc.highlights,
  risks: doc.risks,
  opportunities: doc.opportunities,
  recommendations: doc.recommendations,
  healthScore: doc.healthScore,
  generatedAt: doc.generatedAt,
  model: doc.model,
});

// Two screens opened together (the dashboard and the AI Assistant) share one answer
const inFlight = new Map();

/** Only the figures behind a write-up (its "View more"), worked out now. The AI isn't asked. */
export async function getSummaryFigures(period = "month", sections = new Set(SECTIONS)) {
  const { _days, ...figures } = await buildPeriodFigures(period, sections);
  return { figures, insight: null, cached: false };
}

/**
 * { figures, insight, cached, error } for a period (today, week, month, lastMonth, last30...).
 * insight is null when no AI is available: the figures are still returned.
 *
 * sections: what the reader may see. quick: only the write-up is wanted (the dashboard's card), so a
 * recent one is returned without working the figures out again; figures is then null.
 */
export function getBusinessSummary(period = "month", { regenerate = false, sections = new Set(SECTIONS), quick = false } = {}) {
  const key = `${period}|${sectionsKey(sections)}|${regenerate}|${quick}`;
  if (!inFlight.has(key)) {
    inFlight.set(key, summarise(period, { regenerate, sections, quick }).finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
}

async function summarise(period, { regenerate, sections, quick }) {
  const which = sectionsKey(sections);
  const range = getPeriodDays(period) || getPeriodDays("today");
  if (quick && !regenerate) {
    const recent = await AIInsight.findOne({ from: range.from, to: range.to, sections: which }).lean();
    if (recent?.generatedAt && Date.now() - new Date(recent.generatedAt).getTime() < MIN_REFRESH_MS) {
      return { figures: null, insight: shape(recent), cached: true };
    }
  }

  const figures = await buildPeriodFigures(period, sections);
  const { _days: days, ...forAI } = figures;
  // The same days give the same write-up, whatever the period is called ("today" is "month" on the 1st)
  const hash = fingerprint({ ...forAI, label: undefined, period: undefined });
  const saved = await AIInsight.findOne({ from: days.from, to: days.to, sections: which }).lean();

  if (!regenerate && isFresh(saved, hash, MIN_REFRESH_MS)) {
    return { figures: forAI, insight: shape(saved), cached: true };
  }

  const result = await generateAIText(SUMMARY_PROMPT + JSON.stringify(forAI), { json: true });
  if (!result.success) {
    // The last write-up, marked as older, is better than none
    return { figures: forAI, insight: saved ? { ...shape(saved), outOfDate: true } : null, cached: Boolean(saved), error: result.error };
  }

  const data = result.data || {};
  const doc = await AIInsight.findOneAndUpdate(
    { from: days.from, to: days.to, sections: which },
    {
      $set: {
        period,
        label: figures.label,
        hash,
        summary: String(data.summary || "").trim(),
        highlights: asTexts(data.highlights, 4),
        risks: asTexts(data.risks, 4),
        opportunities: asTexts(data.opportunities, 3),
        recommendations: asTexts(data.recommendations, 4),
        healthScore: asPercent(data.healthScore),
        provider: result.meta.provider,
        model: result.meta.model,
        executionTimeMs: result.meta.executionTimeMs,
        generatedAt: new Date(),
      },
    },
    { upsert: true, new: true }
  ).lean();
  return { figures: forAI, insight: shape(doc), cached: false };
}
