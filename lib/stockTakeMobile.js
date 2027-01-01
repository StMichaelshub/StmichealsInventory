/**
 * The phone counter's sign-in, made by /api/stock-take/mobile/auth, and what it may see.
 * It opens one stock take for counting and nothing else (lib/jwt.js verifyScopedToken).
 */
import Staff from "@/models/Staff";
import { getTokenFromRequest, verifyScopedToken } from "@/lib/jwt";
import { StockTakeError } from "@/lib/stockTakeServer";

export const MOBILE_SCOPE = "stock-take-mobile";

/** Whoever signed in on this phone: { staffId, staffName, role, stockTakeId }. */
export function requireMobileSession(req) {
  const session = verifyScopedToken(getTokenFromRequest(req), MOBILE_SCOPE);
  if (!session?.staffId) throw new StockTakeError("Please sign in again.", 401);
  if (req.query.id && String(req.query.id) !== String(session.stockTakeId)) {
    throw new StockTakeError("This sign-in is for a different stock take", 403);
  }
  return session;
}

/** Before saving: the sign-in lasts 12 hours, and somebody can leave in that time. */
export async function requireActiveStaff(session) {
  const active = await Staff.exists({ _id: session.staffId, isActive: { $ne: false } });
  if (!active) throw new StockTakeError("This staff account is no longer active.", 401);
}

/** Only an admin is shown what the system holds. Everyone else counts what is on the shelf. */
export const seesSystemQty = (session) => session?.role === "admin";

/** "1 Jan, 10:42" as the business sees it, whichever country the server is in. */
export const localTime = (date) =>
  date.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });

/** Runs a phone request, answering a StockTakeError with its own message. */
export async function answerMobile(res, name, run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof StockTakeError) return res.status(error.status).json({ error: error.message, ...error.extra });
    console.error(`Phone stock take ${name} failed:`, error);
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
}
