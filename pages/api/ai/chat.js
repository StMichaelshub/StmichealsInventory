/**
 * /api/ai/chat
 * GET   suggested questions
 * POST  { message, history: [{ role, content }], mode: "business" | "support" }
 *       → { response, source: "ai" | "help" | "error", articles }
 *
 * The answer only uses the figures the person asking may see (lib/ai/sections sectionsFor).
 */
import { mongooseConnect } from "@/lib/mongodb";
import { allowAI, sendAIError } from "@/lib/ai/access";
import { answerQuestion, suggestionsFor } from "@/lib/ai/assistant";

// An AI answer can take longer than a request is usually given on Vercel
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (!allowAI(req, res)) return undefined;
  if (req.method === "GET") return res.status(200).json({ success: true, suggestions: suggestionsFor(req.user) });
  if (req.method !== "POST") return res.status(405).json({ success: false, error: "Method not allowed" });

  const { message, history, mode } = req.body || {};
  if (typeof message !== "string" || !message.trim()) return res.status(400).json({ success: false, error: "Type a question first." });
  try {
    await mongooseConnect();
    const answer = await answerQuestion({ message, history, user: req.user, mode: mode === "support" ? "support" : "business" });
    return res.status(200).json({ success: answer.source !== "error", ...answer });
  } catch (error) {
    return sendAIError(res, error, "answer that");
  }
}
