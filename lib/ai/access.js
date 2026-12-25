/**
 * Who may use which part of the AI. Every AI route checks here, on top of the area check in
 * lib/auth-middleware.
 */
import { authMiddleware, isStaff, userHasPermission } from "@/lib/auth-middleware";
import { canSeeSummary } from "@/lib/ai/sections";

/** The assistant: anyone with the Support Center, or with the dashboard. */
export const canAsk = (user) => user?.role === "admin" || ["support", "dashboard"].some((permission) => userHasPermission(user, permission));

/** The summary is of how a period went, so it needs what the dashboard shows. */
export const canSeeBusiness = (user) => canSeeSummary(user);

/** A price suggestion is for someone who can change prices. */
export const canPriceProducts = (user) => user?.role === "admin" || ["manage.products", "hotel.products"].some((permission) => userHasPermission(user, permission));

export const isAdminUser = (user) => user?.role === "admin";

/**
 * Signs the request in and applies `allowed(user)`. Returns true when the route may carry on;
 * otherwise it has already answered.
 */
export function allowAI(req, res, allowed = canAsk) {
  const authError = authMiddleware(req, res);
  if (authError) return false;
  if (!isStaff(req) || !allowed(req.user)) {
    res.status(403).json({ success: false, error: "Your account can't use this part of the AI Assistant. An admin can give access in Setup → Users." });
    return false;
  }
  return true;
}

/** An error from the AI code as a response: its own status (400, 404, 409) or a 500. */
export function sendAIError(res, error, what) {
  if (error?.status && error.status < 500) return res.status(error.status).json({ success: false, error: error.message });
  console.error(`[AI] ${what}:`, error);
  return res.status(500).json({ success: false, error: `Could not ${what}. Please try again.` });
}
