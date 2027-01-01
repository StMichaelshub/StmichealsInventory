import { barcodeCodes, barcodeKeys, groupByProduct, isCounted, productBaseName, productCount, splitPacks } from "@/lib/stockTakeCounts";

export const plural = (count, word) => `${count} ${word}${Math.abs(Number(count)) === 1 ? "" : "s"}`;

const isNumber = (value) => value !== null && value !== undefined;

/** A quantity to two decimals at most: 2.9166667 is 2.92. */
export const quantityText = (value) => String(Math.round((Number(value) || 0) * 100) / 100 + 0);

/** "4 packs + 12 units", leaving out a side that is not there. */
export function packsText(packs, units) {
  return [isNumber(packs) ? plural(quantityText(packs), "pack") : null, isNumber(units) ? plural(quantityText(units), "unit") : null]
    .filter(Boolean)
    .join(" + ");
}

const signed = (value) => `${value > 0 ? "+" : ""}${quantityText(value)}`;

/** A product's difference from the system: "+3", or for packs "-1 pack, -5 units". */
export function differenceText({ net, size, isPack }) {
  if (!isPack) return signed(net);
  const { packs, units } = splitPacks(net, size);
  const parts = [
    packs ? `${signed(packs)} pack${Math.abs(packs) === 1 ? "" : "s"}` : null,
    units ? `${signed(units)} unit${Math.abs(units) === 1 ? "" : "s"}` : null,
  ];
  return parts.filter(Boolean).join(", ") || "0";
}

/** The count's lines as products, the way the pages show them: a pack and its units are one. */
export function countProducts(items) {
  return groupByProduct(items).map((group) => {
    const { main, units, lines } = group;
    const line = main || units;
    const result = productCount(group);
    const isPack = Boolean(main && units);
    const latest = lines.filter(isCounted).sort((a, b) => new Date(b.countedAt || 0) - new Date(a.countedAt || 0))[0];
    return {
      ...group,
      ...result,
      isPack,
      name: productBaseName(line.productName),
      barcodes: barcodeCodes(line.barcode),
      barcodeKeys: [...new Set([...barcodeKeys(line.barcode), ...barcodeKeys(line.childBarcodes)])],
      category: line.categoryName || "",
      note: line.note || "",
      countedBy: lines.filter(isCounted).map((counted) => counted.countedBy),
      latest,
      countText: !latest ? "" : isPack ? packsText(main.countedQty, units.countedQty) : quantityText(line.countedQty),
      systemText: isPack ? packsText(result.expected.main, result.expected.units) : quantityText(result.expected.main),
    };
  });
}

/** "10:42" today, "6 Oct" before that. */
export function whenText(value) {
  const date = new Date(value || NaN);
  if (Number.isNaN(date.getTime())) return "";
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
