/**
 * Which parts of the business a person's AI may see, from their permissions: the same parts the app's
 * menu already shows them. Used on the server (what the AI is given and what it sends back) and on
 * the AI Assistant page (which tabs and kinds of advice to show), so the two always agree.
 *
 * No database or server code here: the page imports it too.
 */
import { normalizePermissions } from "@/lib/permission-utils";

export const SECTIONS = ["sales", "stock", "expenses", "credit", "vendors", "bakery", "hotel"];

// What opens each section, as in the menu: the section's own pages
const SECTION_PERMISSIONS = {
  sales: ["dashboard", "reporting"],
  stock: ["stock", "manage.products", "hotel.products"],
  expenses: ["expenses"],
  credit: ["expenses", "dashboard"],
  vendors: ["manage.purchase-orders", "expenses"],
  bakery: ["bakery"],
  hotel: ["hotel.report"],
};

/** The sections of the figures this signed-in person may see. */
export function sectionsFor(user) {
  if (!user) return new Set();
  if (user.role === "admin") return new Set(SECTIONS);
  const granted = normalizePermissions(user.permissions);
  const has = (permission) => granted.some((entry) => entry === permission || String(entry).startsWith(`${permission}.`));
  return new Set(SECTIONS.filter((section) => SECTION_PERMISSIONS[section].some(has)));
}

/** The same sections always give the same key: saved summaries are kept per key. */
export const sectionsKey = (sections) => [...sections].sort().join(",");

/** The summary is of how a period went, so it needs the sales figures. */
export const canSeeSummary = (user) => user?.role === "admin" || sectionsFor(user).has("sales");

/**
 * The sections each kind of advice is written from. A person sees a kind of advice only when they
 * can see all of them: business advice draws on everything, so in practice only an admin sees it.
 */
export const ADVICE_SECTIONS = {
  business: SECTIONS,
  restock: ["stock"],
  products: ["stock", "sales"],
  bakery: ["bakery"],
  hotel: ["hotel"],
};

/** Which of these kinds apply at a location: baking only at the main one, rooms only at the Hotel. */
export const adviceKindsAt = (site, kinds) => kinds.filter((kind) => (kind !== "bakery" || site.isMain) && (kind !== "hotel" || site.isHotel));

/** The kinds of advice this person may read. */
export function adviceKindsFor(user) {
  const kinds = Object.keys(ADVICE_SECTIONS);
  if (user?.role === "admin") return kinds;
  const sections = sectionsFor(user);
  return kinds.filter((kind) => ADVICE_SECTIONS[kind].every((section) => sections.has(section)));
}
