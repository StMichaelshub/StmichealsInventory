/**
 * How St Michael's works, given to every AI prompt so its answers read the figures correctly, and
 * the small helpers the AI features share.
 */
import crypto from "crypto";
import { COVER_DAYS, LEAD_DAYS, LONG_LIFE_NOT_SELLING_DAYS, NOT_SELLING_DAYS, SAFETY_DAYS } from "@/lib/ai/businessFacts";

export const BUSINESS_RULES = `ABOUT THE BUSINESS (read every figure by these):
- St Michael's Hub, in Nigeria. Money is Nigerian Naira (₦); write amounts like ₦12,500.
- Two sites: the Warehouse (a shop with a till and the store website, where the bakery also works) and the Hotel (rooms, a restaurant and lounge).
- Sales are completed till sales. Credit sales are money customers still owe. Refunded and voided sales are left out.
- Bakery: bread is baked at the Warehouse from Pastry products. Baking batches put it into stock; batches of bread go out to sales staff and wholesale customers and are valued at cost. What comes back is counted as returned. Losses are approved by an admin. Bread is baked, never ordered from vendors.
- Hotel: a room's price is for one night. Occupancy is room nights sold out of all room nights. Stays booked as reservations become sales when completed.
- Restock quantities are already worked out from the last 30 days of sales: ${LEAD_DAYS} days to delivery, ${SAFETY_DAYS} days' cushion, and ${COVER_DAYS} days of stock after it arrives. Each location's are from its own stock and sales, and "move" is stock another location can spare, to be moved instead of bought. Use them as given. stockSplitIsEstimated means the records don't show for certain how much is at each location: suggest counting it.
- A product with stock is "not selling" when it has had no sale in ${NOT_SELLING_DAYS} days (${LONG_LIFE_NOT_SELLING_DAYS} for home, kitchen and other goods that keep).
- Never invent a figure, product or trend. If the figures given don't hold the answer, say what is missing and where in the app to look.`;

/** JSON with keys in order at every depth, so the same figures always give the same fingerprint. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export const fingerprint = (figures) => crypto.createHash("sha256").update(stable(figures)).digest("hex");

/**
 * Whether a saved answer can be shown again: written in the last `minRefreshMs` whatever has changed
 * since, or from the same figures within a day. Asking the AI again after every sale would use up a
 * free key's allowance by mid-morning.
 */
export function isFresh(doc, hash, minRefreshMs) {
  if (!doc?.generatedAt) return false;
  const age = Date.now() - new Date(doc.generatedAt).getTime();
  return age < minRefreshMs || (doc.hash === hash && age < 24 * 60 * 60 * 1000);
}

const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []);
/** Text the AI returned, whether as a string or an object with a title. */
export const asTexts = (value, limit = 6) =>
  asList(value)
    .map((entry) => (typeof entry === "string" ? entry : entry?.title || entry?.text || entry?.description || ""))
    .map((entry) => String(entry).trim())
    .filter(Boolean)
    .slice(0, limit);

const PRIORITIES = ["critical", "high", "medium", "low"];
export const asPriority = (value, fallback = "medium") => (PRIORITIES.includes(value) ? value : fallback);
export const asPercent = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
