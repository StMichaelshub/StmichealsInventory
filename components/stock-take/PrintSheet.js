import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { differenceText } from "./products";

const cell = { border: "1px solid #999", padding: "4px 6px", textAlign: "left", verticalAlign: "top" };

/**
 * What Print puts on paper, and nothing else of the page: while counting, a sheet to write counts on;
 * on the review, what the count found.
 */
export default function PrintSheet({ stockTake, products, withResults, locationNotes = {} }) {
  const [isReady, setIsReady] = useState(false);
  useEffect(() => setIsReady(true), []);
  if (!isReady) return null;

  return createPortal(
    <div id="print-section" className="stock-take-sheet">
      <h1>{withResults ? "Stock take result" : "Stock count sheet"}</h1>
      <p>
        {stockTake.locationName} · {stockTake.title} · {stockTake.reference} · Printed {new Date().toLocaleString("en-GB")}
      </p>
      {!withResults && <p>Counted by: ____________________________ Date and time: ____________________________</p>}
      <table>
        <thead>
          <tr>
            {["#", "Product", "Barcode", ...(withResults ? ["System", "Counted", "Difference", "Reason"] : ["Counted", "Note"])].map((name) => (
              <th key={name} style={cell}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {products.map((product, index) => (
            <tr key={product.productId}>
              <td style={cell}>{index + 1}</td>
              <td style={cell}>
                {product.name}
                {locationNotes[product.productId] ? ` (${locationNotes[product.productId]})` : ""}
              </td>
              <td style={cell}>{product.barcodes[0] || ""}</td>
              {withResults ? (
                <>
                  <td style={cell}>{product.systemText}</td>
                  <td style={cell}>{product.countText || "Not counted"}</td>
                  <td style={cell}>{product.isStarted ? differenceText(product) : ""}</td>
                  <td style={cell}>{product.hasVariance ? product.lines.map((line) => line.reason).find(Boolean) || "" : ""}</td>
                </>
              ) : (
                <>
                  <td style={{ ...cell, minWidth: "38mm" }}>
                    {product.isPack ? `____ packs of ${product.size}  +  ____ units` : ""}
                  </td>
                  <td style={{ ...cell, minWidth: "30mm" }} />
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {withResults && (
        <p>
          Checked by: ____________________________ Signature: ____________________________
        </p>
      )}
      <style jsx global>{`
        .stock-take-sheet {
          display: none;
        }
        @media print {
          body > *:not(.stock-take-sheet) {
            display: none !important;
          }
          .stock-take-sheet {
            display: block;
            color: #000;
            font-size: 11px;
          }
          .stock-take-sheet h1 {
            margin: 0 0 4px;
            color: #000;
            font-size: 18px;
            font-weight: 700;
          }
          .stock-take-sheet p {
            margin: 0 0 8px;
          }
          .stock-take-sheet th,
          .stock-take-sheet td {
            background: none !important;
            color: #000 !important;
          }
          .stock-take-sheet table {
            width: 100%;
            margin-bottom: 10px;
            border-collapse: collapse;
          }
          .stock-take-sheet tr {
            break-inside: avoid;
          }
        }
      `}</style>
    </div>,
    document.body
  );
}
