/**
 * Which products belong to the Warehouse and which to the Hotel. Used by the product lists, the
 * hotel pages and the server, so they always agree.
 *
 * A product lists the names (older ones: the ids) of the locations it is sold at. It can be at both.
 */

const token = (value) => String(value || "").trim().toLowerCase();

export const LOCATION_SCOPES = {
  warehouse: { name: "Warehouse", site: "store", match: /warehouse/i },
  hotel: { name: "Hotel", site: "hotel", match: /hotel/i },
};

/** The location of a scope ("warehouse" | "hotel"): by name first, then by the website it serves. */
export function pickScopeLocation(locations = [], scope) {
  const rule = LOCATION_SCOPES[scope];
  if (!rule) return null;
  const list = Array.isArray(locations) ? locations : [];
  return (
    list.find((location) => token(location?.name) === token(rule.name)) ||
    list.find((location) => rule.match.test(location?.name || "")) ||
    list.find((location) => location?.publicSite === rule.site) ||
    null
  );
}

const locationTokens = (product) => (Array.isArray(product?.locations) ? product.locations : []).map(token).filter(Boolean);

/** Whether a product is sold at this location ({ _id, name }). */
export function isProductAt(product, location) {
  if (!location) return false;
  const names = new Set([token(location.name), token(location._id)].filter(Boolean));
  return locationTokens(product).some((entry) => names.has(entry));
}

/** Not sold anywhere yet, so on neither list. */
export const hasNoLocation = (product) => locationTokens(product).length === 0;
