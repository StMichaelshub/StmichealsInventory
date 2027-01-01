/**
 * The counting rules shared by the stock take pages, the phone counter and the server.
 *
 * A product sold in packs has two lines on a count. Its first line is the packs, and holds the
 * system's stock in packs: 4.5 is four packs and half of one. Its second line is the single units,
 * and has no system figure of its own.
 */

export const OPEN_STATUSES = ["draft", "in-progress"];

export const isOpenCount = (stockTake) => OPEN_STATUSES.includes(stockTake?.status);

export const isCounted = (item) => item?.countedQty !== null && item?.countedQty !== undefined;

export const isUnitsLine = (item) => item?.countType === "loose-units";

export function generateStockTakeRef() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `ST-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${rand}`;
}

/** Selling single units out of a pack leaves figures such as 2.9999999: this reads them as 3. */
export function tidyQuantity(value) {
  const number = Number(value) || 0;
  const whole = Math.round(number);
  return Math.abs(number - whole) < 1e-6 ? whole + 0 : number;
}

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100 + 0;

/** The product's name without the units line's "(Units)". Older counts say "(Loose Units)". */
export function productBaseName(name) {
  return String(name || "").replace(/\s*\((Loose )?Units\)$/i, "");
}

/* ─── Counting a line ───────────────────────────────────────────────── */

export function markItemCounted(item, countedQty, countedBy = "System", at = new Date()) {
  item.countedQty = Number(countedQty) || 0;
  item.variance = item.countedQty - (item.systemQty || 0);
  item.varianceValue = item.variance * (item.costPrice || 0);
  item.status = "counted";
  item.countedAt = at;
  item.countedBy = countedBy;
  item.reason = item.variance !== 0 ? item.reason || "Stock Take" : "";
  // Counted on the shelf, not zeroed
  item.zeroed = false;
}

/**
 * Zero All and Zero Uncounted: the product ends at exactly 0 when the count is applied, whatever it
 * sold in the meantime. Going by the difference would leave one that kept selling below zero.
 */
export function markItemZeroed(item, countedBy = "System") {
  markItemCounted(item, 0, countedBy);
  item.zeroed = true;
}

const timeOf = (value) => (value ? new Date(value).getTime() : 0);

/** Whether somebody else has counted this line since the person saving last saw it (`seen`: its countedAt then). */
export function countedSince(item, seen, by) {
  return seen !== undefined && isCounted(item) && item.countedBy !== by && timeOf(item.countedAt) !== timeOf(seen);
}

/** Takes a count back off: the line is waiting to be counted again. */
export function clearItemCount(item) {
  item.countedQty = null;
  item.variance = 0;
  item.varianceValue = 0;
  item.status = "pending";
  item.countedAt = null;
  item.countedBy = "";
  item.reason = "";
  item.notes = "";
  item.zeroed = false;
}

/* ─── A product's lines together ────────────────────────────────────── */

/** A count's lines by product: [{ productId, main, units, lines }], in the order they are listed. */
export function groupByProduct(items = []) {
  const groups = new Map();
  for (const item of items || []) {
    const productId = String(item?.productId || item?._id || "");
    if (!productId) continue;
    const group = groups.get(productId) || { productId, main: null, units: null, lines: [] };
    if (isUnitsLine(item)) group.units = item;
    else group.main = item;
    group.lines.push(item);
    groups.set(productId, group);
  }
  return [...groups.values()];
}

/** Stock held in packs as whole packs and single units: 4.5 packs of 24 is 4 packs and 12 units. */
export function splitPacks(quantity, size) {
  const totalUnits = round2((Number(quantity) || 0) * size);
  const packs = Math.trunc(totalUnits / size) + 0;
  return { packs, units: round2(totalUnits - packs * size) };
}

/**
 * What a product's count found.
 * - expected: what each line should hold, a pack's part-pack shown as single units
 * - variance: each counted line against that
 * - net: the product's difference in packs (or in items, for a plain product), and its value at cost
 */
export function productCount({ main, units, lines }) {
  const size = Math.max(1, Number(units?.qtyPerPack) || 1);
  const expected = { main: tidyQuantity(main?.systemQty), units: 0 };
  if (main && units) {
    const split = splitPacks(main.systemQty, size);
    expected.main = split.packs;
    expected.units = split.units;
  }
  const difference = (line, want) => (isCounted(line) ? tidyQuantity(Number(line.countedQty) - want) : null);
  const variance = { main: difference(main, expected.main), units: difference(units, expected.units) };
  // A units line on its own is measured in units
  const net = main ? tidyQuantity((variance.main || 0) + (variance.units || 0) / size) : variance.units || 0;
  const value = round2(net * (Number((main || units)?.costPrice) || 0));
  const counted = lines.filter(isCounted).length;
  return {
    size,
    expected,
    variance,
    net,
    value,
    isStarted: counted > 0,
    isCounted: lines.length > 0 && counted === lines.length,
    hasVariance: counted > 0 && Math.abs(net) > 1e-6,
  };
}

/**
 * The totals kept on the stock take. They count products, not lines: a pack and its units are one.
 * Quantities are added up in units, as packs of 24 and packs of 6 cannot be added together.
 */
export function recalcSummary(stockTake) {
  const totals = { system: 0, counted: 0, net: 0, value: 0, over: 0, short: 0, done: 0, matching: 0 };
  const groups = groupByProduct(stockTake.items || []);
  for (const group of groups) {
    const result = productCount(group);
    const size = group.main ? result.size : 1;
    const net = result.net * size;
    totals.system += (Number(group.main?.systemQty) || 0) * size;
    if (!result.isStarted) continue;
    totals.counted += (Number(group.main?.countedQty) || 0) * size + (Number(group.units?.countedQty) || 0);
    totals.net += net;
    totals.value += result.value;
    if (net > 0) totals.over += net;
    else totals.short -= net;
    if (!result.isCounted) continue;
    totals.done += 1;
    if (!result.hasVariance) totals.matching += 1;
  }
  stockTake.totalItems = groups.length;
  stockTake.countedItems = totals.done;
  stockTake.totalSystemQty = round2(totals.system);
  stockTake.totalCountedQty = round2(totals.counted);
  stockTake.totalVariance = round2(totals.net);
  stockTake.totalVarianceValue = round2(totals.value);
  stockTake.positiveVariance = round2(totals.over);
  stockTake.negativeVariance = round2(totals.short);
  stockTake.accuracyRate = groups.length > 0 ? Math.round((totals.matching / groups.length) * 100) : 0;
}

/* ─── Barcodes ──────────────────────────────────────────────────────── */

/**
 * A barcode as it is compared. Phones read one code in more than one form (a 12-digit UPC can come
 * back as 13 digits with a 0 in front) and printed codes are often stored with dashes.
 */
export function barcodeKey(code) {
  const text = String(code || "").trim().toLowerCase().replace(/-/g, "");
  return /^\d+$/.test(text) ? text.replace(/^0+/, "") || "0" : text;
}

/** The codes in a product's barcode field, which can hold several. A units line ends in "-LU". */
export function barcodeCodes(barcode) {
  return String(barcode || "")
    .replace(/-LU$/i, "")
    .split(/[,;\s|]+/)
    .filter(Boolean);
}

export const barcodeKeys = (barcode) => barcodeCodes(barcode).map(barcodeKey);
