/**
 * /api/ai/advice
 * GET   ?type=&status=   saved advice, waiting first then most urgent; only the kinds the person's
 *                        permissions cover (lib/ai/sections adviceKindsFor), listed in `kinds`
 * POST  { type }          ask for new advice: business | restock | products | bakery | hotel (admin)
 * PUT   { id, action: "approve" | "reject" | "implement", reason }  decide on it (admin)
 *
 * Advice never changes anything in the business; it records what was suggested and what was decided.
 */
import { mongooseConnect } from "@/lib/mongodb";
import { allowAI, isAdminUser, sendAIError } from "@/lib/ai/access";
import { decideAdvice, generateAdvice, listAdvice } from "@/lib/ai/advice";
import { adviceKindsFor } from "@/lib/ai/sections";

// An AI answer can take longer than a request is usually given on Vercel
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (!allowAI(req, res)) return undefined;
  try {
    if (req.method === "GET") {
      // Advice is written from figures: each kind only for someone who can see them. Price
      // suggestions belong to their product's page, so they are never listed here.
      const allowed = adviceKindsFor(req.user);
      if (!allowed.length) return res.status(200).json({ success: true, advice: [], kinds: [] });
      await mongooseConnect();
      const type = allowed.includes(req.query.type) ? req.query.type : undefined;
      const status = ["pending", "approved", "rejected", "implemented"].includes(req.query.status) ? req.query.status : undefined;
      const rows = await listAdvice({ types: type ? [type] : allowed, status, limit: req.query.limit });
      return res.status(200).json({ success: true, advice: rows, kinds: allowed });
    }
    if (!isAdminUser(req.user)) return res.status(403).json({ success: false, error: "Only an admin can ask for or decide on advice." });
    await mongooseConnect();
    if (req.method === "POST") {
      const result = await generateAdvice(String(req.body?.type || ""));
      return res.status(200).json({ success: Boolean(result.recommendation), ...result });
    }
    if (req.method === "PUT") {
      const { id, action, reason } = req.body || {};
      if (action === "reject" && !String(reason || "").trim()) return res.status(400).json({ success: false, error: "Give a reason for rejecting it." });
      const advice = await decideAdvice(id, action, { name: req.user?.name || req.user?.email || "Admin", reason });
      return res.status(200).json({ success: true, advice });
    }
    return res.status(405).json({ success: false, error: "Method not allowed" });
  } catch (error) {
    return sendAIError(res, error, "work on that advice");
  }
}
