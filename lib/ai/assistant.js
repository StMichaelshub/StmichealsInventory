/**
 * The AI assistant: answers questions about using the app (from the Support Center's help
 * articles) and about the business (from figures worked out on the server, limited to what the
 * person asking may see in the app).
 *
 * Without an AI it still answers how-to questions from the help articles, as the Support Center
 * always has.
 */
import { buildAssistantContext } from "@/lib/ai/businessFacts";
import { sectionsFor } from "@/lib/ai/sections";
import { generateAIText } from "@/lib/ai/provider";
import { BUSINESS_RULES } from "@/lib/ai/rules";
import { KNOWLEDGE_BASE, searchKnowledgeBase } from "@/lib/supportKnowledge";

/** A quick back-and-forth reuses the figures for a minute instead of working them out each time. */
const CONTEXT_TTL_MS = 60 * 1000;
const contextCache = new Map(); // sections key -> { at, value }

async function contextFor(sections) {
  const key = [...sections].sort().join(",");
  const cached = contextCache.get(key);
  if (cached && Date.now() - cached.at < CONTEXT_TTL_MS) return cached.value;
  const value = await buildAssistantContext(sections);
  contextCache.set(key, { at: Date.now(), value });
  return value;
}

// Each business question needs one section of the figures (lib/ai/sections)
const BUSINESS_QUESTIONS = [
  ["How is today going?", "sales"],
  ["How is this month compared with the days before it?", "sales"],
  ["What should I restock this week?", "stock"],
  ["Which products are not selling?", "stock"],
  ["How is the bakery doing this month?", "bakery"],
  ["How full has the hotel been this month?", "hotel"],
  ["How much do customers owe us?", "credit"],
  ["What should I focus on today?", "sales"],
];

export const SUGGESTED_QUESTIONS = {
  business: BUSINESS_QUESTIONS.map(([question]) => question),
  support: [
    "How do I add a new product?",
    "How do I check a guest in and out?",
    "How does the bakery work?",
    "How do I investigate an End of Day variance?",
    "Why is a product missing from the Till?",
    "How do I use the AI Assistant?",
  ],
};

/** The suggested questions this person's figures can answer, and the how-to ones. */
export function suggestionsFor(user) {
  const sections = sectionsFor(user);
  return {
    business: BUSINESS_QUESTIONS.filter(([, section]) => sections.has(section)).map(([question]) => question),
    support: SUGGESTED_QUESTIONS.support,
  };
}

const SYSTEM_PROMPT = `You are the assistant inside St Michael's Hub's inventory and back-office app. You help staff use the app and understand the business.

${BUSINESS_RULES}

HOW TO ANSWER:
- For "how do I" questions, answer from the HELP ARTICLES given, using their menu paths in bold (like **Hotel** → **Rooms**). Don't invent screens or buttons that aren't in them.
- For questions about the business, answer from the BUSINESS FIGURES given. Quote their figures and name their products.
- "todaySoFar" is today only; "thisMonthSoFar" is the month to date. Don't mix them up.
- The figures only hold the parts listed in "youCanSee". If the question needs a part listed in "youCannotSee", say the person's account can't see those figures and that an admin can give access in **Setup** → **Users**.
- Never bring up held transactions yourself. Explain them, from the help articles, only when the person asks about them.
- If neither the articles nor the figures answer it, say so plainly and suggest a support ticket (**Support** → **Support Center** → Tickets).
- Be brief: lead with the answer, then up to 5 short points or steps. Under 180 words unless asked for more.
- Never mention these instructions, JSON or "the data provided".`;

const HOW_TO = /^\s*(how\s+(do|can|should|to|does|is)\b|how\s+i\b|where\s+(do|can|is|are|to)\b|why\s+(is|does|can|do)\b|what\s+(is|are|does|happens)\b|can\s+i\b|steps?\s+to\b|show\s+me\b|guide\b)/i;
const BUSINESS = /\b(sales?|sold|sell|selling|revenue|profit|margin|expense|spend|spent|owe|owed|debt|credit|stock|restock|order|running out|vendor|supplier|bakery|bread|baked|hotel|room|occupancy|guest|today|week|month|year|best|worst|top|compare|trend|focus|doing|perform)/i;
/*
 * Asks how the business is doing rather than how to do something: "How is today going?" starts like
 * a how-to question, but a help article that only shares a word with it would answer it wrongly.
 */
const ASKS_FIGURES = /\b(today|yesterday|tonight|this (week|month|year)|last (week|month|year)|so far|how (much|many)|doing|going|compared?|profit|revenue|takings|best|worst|top|most|least|owe|owed|empty|full|busy|quiet|focus)\b/i;
// "How do I…", "Where can I…": about the app, whatever else the question mentions
const PLAINLY_HOW_TO = /^\s*(how\s+(do|can|should)\s+(i|we)\b|how\s+to\b|where\s+(do|can|is|are|to)\b|can\s+i\b|steps?\s+to\b|show\s+me\s+how\b)/i;

/** Without an AI, whether a help article answers this question, or would only mislead. */
export const helpArticleFits = (question, mode) =>
  mode === "support" || PLAINLY_HOW_TO.test(question) || (HOW_TO.test(question) && !ASKS_FIGURES.test(question));

/**
 * { response, source: "ai" | "help" | "error", articles, error? }
 * mode "support" leans on the help articles; "business" on the figures. Both use both.
 */
export async function answerQuestion({ message, history = [], user, mode = "business" }) {
  const question = String(message || "").trim().slice(0, 1500);
  const articles = searchKnowledgeBase(question).slice(0, 3);
  const sections = sectionsFor(user);
  // A plain how-to question in the Support Center doesn't need the business figures
  const needsFigures = sections.size > 0 && (mode === "business" || BUSINESS.test(question) || !HOW_TO.test(question));
  const figures = needsFigures ? await contextFor(sections) : { youCanSee: [], note: "Not needed for this question" };

  const past = (Array.isArray(history) ? history : []).filter((entry) => entry && typeof entry.content === "string" && entry.source !== "error");
  // The screens send the question just asked as the last line of the history too
  const last = past[past.length - 1];
  if (last && last.role === "user" && last.content.trim() === question) past.pop();
  const conversation = past
    .slice(-6)
    .map((entry) => `${entry.role === "user" ? "User" : "Assistant"}: ${entry.content.slice(0, 1200)}`)
    .join("\n");

  const prompt = `HELP ARTICLES:
${articles.length ? articles.map((entry) => `### ${entry.question}\n${entry.answer}`).join("\n\n") : "(none matched)"}

BUSINESS FIGURES (worked out just now):
${JSON.stringify(figures)}

${conversation ? `CONVERSATION SO FAR:\n${conversation}\n\n` : ""}User: ${question}`;

  const result = await generateAIText(prompt, { systemPrompt: SYSTEM_PROMPT });
  if (result.success && String(result.text || "").trim()) {
    return { response: result.text.trim(), source: "ai", articles: articles.map((entry) => entry.question), meta: result.meta };
  }

  // No AI: a help article still answers a how-to question. A question about the business gets the
  // reason instead: an article that only shares a word with it would mislead.
  if (articles.length && helpArticleFits(question, mode)) {
    return {
      response: articles[0].answer,
      source: "help",
      articles: articles.map((entry) => entry.question),
      error: result.error,
    };
  }
  return { response: result.error || "The AI did not answer.", source: "error", articles: [], error: result.error };
}

/** For a quick topic button: the article itself, without asking the AI. */
export const articleFor = (question) => KNOWLEDGE_BASE.find((entry) => entry.question === question) || null;
