/**
 * /api/ai/advice
 * GET   ?locationId=&type=&status=   one location's saved advice (the first location when none is
 *                        given), waiting first then most urgent; only the kinds the person's
 *                        permissions cover (lib/ai/sections adviceKindsFor). `locations` lists every
 *                        location with the kinds that apply there
 * POST  { type, locationId }  ask for new advice about a location: business | restock | products |
 *                        bakery (the Warehouse's) | hotel (the Hotel's) (admin)
 * PUT   { id, action: "approve" | "reject" | "implement", reason }  decide on it (admin)
 *
 * Advice never changes anything in the business; it records what was suggested and what was decided.
 */
import { mongooseConnect } from "@/lib/mongodb";
import { allowAI, isAdminUser, sendAIError } from "@/lib/ai/access";
import { adviceSites, decideAdvice, generateAdvice, listAdvice } from "@/lib/ai/advice";
import { adviceKindsFor } from "@/lib/ai/sections";

// An AI answer can take longer than a request is usually given on Vercel
export const config = { maxDuration: 60 };

const findSite = (sites, id) => sites.find((site) => String(site._id) === String(id || "")) || null;

export default async function handler(req, res) {
  if (!allowAI(req, res)) return undefined;
  try {
    if (req.method === "GET") {
      // Advice is written from figures: each kind only for someone who can see them. Price
      // suggestions belong to their product's page, so they are never listed here.
      const allowed = adviceKindsFor(req.user);
      if (!allowed.length) return res.status(200).json({ success: true, advice: [], locations: [], locationId: "" });
      await mongooseConnect();
      const sites = await adviceSites(allowed);
      const site = findSite(sites, req.query.locationId) || sites[0];
      const locations = sites.map(({ _id, name, kinds }) => ({ _id: String(_id), name, kinds }));
      if (!site) return res.status(200).json({ success: true, advice: [], locations, locationId: "" });
      const type = site.kinds.includes(req.query.type) ? req.query.type : undefined;
      const status = ["pending", "approved", "rejected", "implemented"].includes(req.query.status) ? req.query.status : undefined;
      const rows = await listAdvice({ types: type ? [type] : site.kinds, site, status, limit: req.query.limit });
      return res.status(200).json({ success: true, advice: rows, locations, locationId: String(site._id) });
    }
    if (!isAdminUser(req.user)) return res.status(403).json({ success: false, error: "Only an admin can ask for or decide on advice." });
    await mongooseConnect();
    if (req.method === "POST") {
      const sites = await adviceSites(adviceKindsFor(req.user));
      const result = await generateAdvice(String(req.body?.type || ""), findSite(sites, req.body?.locationId));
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
