import { Fragment } from "react";
import { differenceText, quantityText, whenText } from "./products";
import { formatCurrency } from "@/lib/format";
import { isCounted } from "@/lib/stockTakeCounts";

export const REASON_OPTIONS = [
  "Stock Take",
  "Damaged",
  "Expired",
  "Transfer",
  "Supplier Shortage",
  "Theft",
  "Counting Error",
  "Other",
];

const HEAD = "whitespace-nowrap px-3 py-3 font-semibold text-white";

/**
 * A quantity column. A pack's packs and units sit on lines the height of an input, so each runs
 * straight across the row, and numbers line up on the right under their heading.
 */
function QuantityLines({ product, render, width }) {
  const lines = product.isPack
    ? [["Packs", product.main, "main"], ["Units", product.units, "units"]]
    : [["", product.main || product.units, product.main ? "main" : "units"]];
  return (
    <div className="ml-auto w-fit">
      {lines.map(([label, line, side]) => (
        <div key={side} className="flex h-9 items-center justify-end gap-2">
          {label && <span className="text-xs text-gray-500">{label}</span>}
          <div className={`flex ${width} justify-end text-sm font-semibold tabular-nums text-gray-900`}>{render(line, side, label)}</div>
        </div>
      ))}
    </div>
  );
}

function CountInput({ line, label, name, onCount }) {
  return (
    <input
      type="number"
      min="0"
      step="any"
      data-count-input
      aria-label={`${name}, counted ${label || "quantity"}`.toLowerCase()}
      value={line.countedQty ?? ""}
      onChange={(event) => onCount(line, event.target.value === "" ? null : Number(event.target.value))}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        const inputs = [...event.currentTarget.closest("table").querySelectorAll("[data-count-input]")];
        const next = inputs[inputs.indexOf(event.currentTarget) + 1];
        next?.focus();
        next?.select();
      }}
      className="w-20 rounded border border-gray-400 bg-white px-2 py-1 text-right text-sm text-gray-900 focus:border-transparent focus:ring-2 focus:ring-blue-400"
    />
  );
}

function Status({ product }) {
  const zeroed = product.isCounted && product.lines.every((line) => line.zeroed);
  const [label, dot, text] = product.isCounted
    ? [zeroed ? "Set to 0" : "Counted", "bg-green-600", "text-green-800"]
    : product.isStarted
    ? ["Half counted", "bg-yellow-500", "text-yellow-800"]
    : ["Not counted", "bg-gray-400", "text-gray-600"];
  const who = product.latest?.countedAt ? [product.latest.countedBy, whenText(product.latest.countedAt)].filter(Boolean).join(", ") : "";
  return (
    <>
      <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold ${text}`}>
        <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
        {label}
      </span>
      {who && <div className="text-xs text-gray-500">{who}</div>}
    </>
  );
}

/** The products on a stock take: with boxes to fill in while counting, with reasons on the review. */
export default function CountTable({ products, locationNotes, isReview, isEditable, onCount, onReason }) {
  const tone = (product) => (!product.hasVariance ? "text-gray-600" : product.net > 0 ? "text-green-700" : "text-red-700");

  return (
    <table className="w-full min-w-[640px] text-sm">
      <thead className="table-header-gradient">
        <tr className="text-left">
          <th className={`${HEAD} w-12`}>#</th>
          <th className={HEAD}>Product</th>
          <th className={`${HEAD} hidden w-40 xl:table-cell`}>Barcode</th>
          <th className={`${HEAD} w-32 text-right`}>System</th>
          <th className={`${HEAD} w-36 text-right`}>Counted</th>
          <th className={`${HEAD} text-right lg:w-40`}>Difference</th>
          <th className={`${HEAD} hidden w-32 text-right lg:table-cell`}>Value</th>
          <th className={`${HEAD} w-36`}>Status</th>
        </tr>
      </thead>
      <tbody>
        {products.map((product, index) => {
          const note = locationNotes[product.productId];
          const notes = [...new Set(product.lines.map((line) => line.notes).filter(Boolean))];
          const reasonLine = product.lines.find((line) => isCounted(line) && line.reason) || product.lines.find(isCounted);
          return (
            <Fragment key={product.productId}>
              <tr className={`border-b border-gray-100 ${product.hasVariance ? (product.net > 0 ? "bg-green-50/50" : "bg-red-50/50") : ""}`}>
                <td className="align-middle px-3 py-2 text-xs text-gray-500">{index + 1}</td>
                <td className="align-middle px-3 py-2">
                  <div className="font-medium leading-snug text-gray-900">{product.name}</div>
                  {product.isPack && <div className="text-xs text-gray-600">{product.size} units in a pack</div>}
                  {note && <div className="text-xs font-semibold text-amber-800">{note}</div>}
                  {notes.map((text) => (
                    <div key={text} className="text-xs text-amber-800">{text}</div>
                  ))}
                </td>
                <td className="hidden align-middle px-3 py-2 font-mono text-xs text-gray-600 xl:table-cell" title={product.barcodes.join("\n")}>
                  {product.barcodes[0] || "—"}
                  {product.barcodes.length > 1 && ` +${product.barcodes.length - 1}`}
                </td>
                <td className="align-middle px-3 py-2">
                  <QuantityLines product={product} width="min-w-[2.5rem]" render={(line, side) => quantityText(product.expected[side])} />
                </td>
                <td className="align-middle px-3 py-2">
                  <QuantityLines
                    product={product}
                    width="w-20"
                    render={(line, side, label) =>
                      isEditable && !isReview ? (
                        <CountInput line={line} label={label} name={product.name} onCount={onCount} />
                      ) : isCounted(line) ? (
                        quantityText(line.countedQty)
                      ) : (
                        <span className="text-gray-500">—</span>
                      )
                    }
                  />
                </td>
                <td className={`align-middle px-3 py-2 text-right font-bold tabular-nums ${tone(product)}`}>
                  {product.isStarted ? differenceText(product) : "—"}
                </td>
                <td className={`hidden align-middle px-3 py-2 text-right font-semibold tabular-nums lg:table-cell ${tone(product)}`}>
                  {product.hasVariance ? formatCurrency(Math.abs(product.value)) : "—"}
                </td>
                <td className="align-middle px-3 py-2"><Status product={product} /></td>
              </tr>
              {isReview && product.hasVariance && reasonLine && (
                <tr className="border-b border-gray-100 bg-gray-50">
                  <td colSpan={8} className="px-3 py-2">
                    {isEditable ? (
                      <label className="flex items-center gap-3 text-sm text-gray-600 lg:justify-end">
                        Reason for the difference
                        <select
                          value={reasonLine.reason || REASON_OPTIONS[0]}
                          onChange={(event) => onReason(product, event.target.value)}
                          className="form-select !w-56"
                        >
                          {REASON_OPTIONS.map((reason) => (
                            <option key={reason} value={reason}>{reason}</option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <p className="text-sm text-gray-600 lg:text-right">
                        Reason for the difference: <strong className="text-gray-900">{reasonLine.reason || REASON_OPTIONS[0]}</strong>
                      </p>
                    )}
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
