import { useMemo } from "react";
import styles from "./phone.module.css";
import { differenceText, whenText } from "./products";
import { barcodeKey } from "@/lib/stockTakeCounts";

/** Rows drawn at once; more on request, so a long list stays quick on a cheap phone. */
const PAGE = 50;

const byLatest = (a, b) => new Date(b.latest?.countedAt || 0) - new Date(a.latest?.countedAt || 0);

/** How the list opens. The page keeps this, so the list is as it was left when a product closes. */
export const FIRST_VIEW = { show: "left", category: "", term: "", shown: PAGE };

/** Every product on the count: what is left, what is counted, and any of them by name. */
export default function CountList({ products, view, onView, staffName, seesSystem, isWaiting, onOpen }) {
  const { show, category, term, shown } = view;
  const change = (next) => onView({ ...view, shown: PAGE, ...next });

  const groups = useMemo(() => {
    const counted = products.filter((product) => product.isStarted).sort(byLatest);
    return {
      left: { label: "Left", products: products.filter((product) => !product.isCounted) },
      counted: { label: "Counted", products: counted },
      mine: { label: "Mine", products: counted.filter((product) => product.countedBy.includes(staffName)) },
      ...(seesSystem ? { different: { label: "Different", products: counted.filter((product) => product.hasVariance) } } : {}),
    };
  }, [products, staffName, seesSystem]);

  const categories = useMemo(() => [...new Set(products.map((product) => product.category).filter(Boolean))].sort(), [products]);

  // Searching looks through every product, whichever group is open
  const search = term.trim().toLowerCase();
  const rows = useMemo(() => {
    const pool = search ? products : groups[show].products;
    return pool.filter(
      (product) =>
        (!category || product.category === category) &&
        (!search ||
          product.name.toLowerCase().includes(search) ||
          (search.length > 2 && product.barcodeKeys.some((key) => key.includes(barcodeKey(search)))))
    );
  }, [products, groups, show, category, search]);

  return (
    <section className={styles.body}>
      <input
        type="search"
        className={styles.search}
        value={term}
        onChange={(event) => change({ term: event.target.value })}
        placeholder="Find any product by name"
        aria-label="Find any product by name or barcode"
      />
      {!search && (
        <div className={styles.chips}>
          {Object.entries(groups).map(([key, group]) => (
            <button key={key} type="button" className={show === key ? styles.isOn : ""} aria-pressed={show === key} onClick={() => change({ show: key })}>
              {group.label} {group.products.length}
            </button>
          ))}
        </div>
      )}
      {categories.length > 1 && (
        <select className={styles.search} value={category} onChange={(event) => change({ category: event.target.value })} aria-label="Category">
          <option value="">All categories</option>
          {categories.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
      )}

      {rows.length === 0 && (
        <p className={styles.quiet}>
          {search ? "Nothing on this count matches." : show === "left" ? "Nothing left here. Every product is counted." : "Nothing here yet."}
        </p>
      )}
      <ul className={styles.rows}>
        {rows.slice(0, shown).map((product) => (
          <li key={product.productId}>
            <button type="button" onClick={() => onOpen(product)}>
              <span className={styles.rowMain}>
                <span className={styles.rowName}>{product.name}</span>
                <span className={styles.rowFacts}>
                  {product.isStarted
                    ? [product.latest.countedBy, isWaiting(product) ? "not sent yet" : whenText(product.latest.countedAt)].filter(Boolean).join(" · ")
                    : [product.isPack ? `Pack of ${product.size}` : "", product.barcodes[0] || "No barcode"].filter(Boolean).join(" · ")}
                </span>
                {product.note && <span className={styles.rowNote}>{product.note}</span>}
              </span>
              <span className={styles.rowCount}>
                {product.isStarted ? product.countText : "Count"}
                {product.isStarted && !product.isCounted && <em>Half counted</em>}
                {seesSystem && product.isCounted && product.hasVariance && (
                  <em className={product.net > 0 ? styles.isOver : styles.isShort}>{differenceText(product)}</em>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {rows.length > shown && (
        <button type="button" className={`${styles.button} ${styles.isWide}`} onClick={() => change({ shown: shown + PAGE })}>
          Show more ({rows.length - shown})
        </button>
      )}
    </section>
  );
}
