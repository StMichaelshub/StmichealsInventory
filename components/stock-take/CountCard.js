import { useEffect, useRef, useState } from "react";
import styles from "./phone.module.css";
import { differenceText, packsText, whenText } from "./products";
import { isCounted, productCount, tidyQuantity } from "@/lib/stockTakeCounts";

const asQuantity = (text) => (String(text).trim() === "" ? null : Number(text));
const isQuantity = (value) => value === null || (Number.isFinite(value) && value >= 0);
const textOf = (line) => (isCounted(line) ? String(line.countedQty) : "");

function QuantityBox({ label, value, onChange, onEnter, inputRef }) {
  const step = (by) => onChange(String(Math.max(0, tidyQuantity((Number(value) || 0) + by))));
  return (
    <div className={styles.quantity}>
      <label>
        {label}
        <input
          ref={inputRef}
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            onEnter();
          }}
        />
      </label>
      <button type="button" onClick={() => step(-1)} aria-label={`One less, ${label}`}>−</button>
      <button type="button" onClick={() => step(1)} aria-label={`One more, ${label}`}>+</button>
    </div>
  );
}

/** One product being counted, or a count being corrected, added to or taken off. */
export default function CountCard({ product, from, seesSystem, closed, onSave, onCancel }) {
  const { main, units, isPack } = product;
  const line = main || units;
  const wasCounted = product.isStarted;
  const [adding, setAdding] = useState(false);
  const [first, setFirst] = useState(textOf(line));
  const [second, setSecond] = useState(isPack ? textOf(units) : "");
  const [error, setError] = useState("");
  const firstRef = useRef(null);
  const secondRef = useRef(null);

  useEffect(() => {
    firstRef.current?.focus();
    firstRef.current?.select();
  }, [adding]);

  const chooseAdding = (next) => {
    setAdding(next);
    setError("");
    setFirst(next ? "" : textOf(line));
    setSecond(next || !isPack ? "" : textOf(units));
  };

  // What each line will hold once saved: null leaves it as it is
  const result = (target, text) => {
    const entered = asQuantity(text);
    if (entered === null) return null;
    return adding ? tidyQuantity((Number(target.countedQty) || 0) + entered) : entered;
  };
  const nextFirst = result(line, first);
  const nextSecond = isPack ? result(units, second) : null;
  const isValid = isQuantity(asQuantity(first)) && isQuantity(asQuantity(second));
  const hasEntry = nextFirst !== null || nextSecond !== null;

  const lines = [
    { ...line, countedQty: nextFirst ?? line.countedQty },
    ...(isPack ? [{ ...units, countedQty: nextSecond ?? units.countedQty }] : []),
  ];
  const preview = isValid && hasEntry ? productCount({ main: main ? lines[0] : null, units: isPack ? lines[1] : units, lines }) : null;

  const total = isPack
    ? packsText(nextFirst ?? main.countedQty, nextSecond ?? units.countedQty)
    : String(nextFirst ?? line.countedQty ?? 0);

  const save = () => {
    if (!isValid) return setError("Enter zero or more.");
    if (!hasEntry) return setError(isPack ? "Enter the packs, the units, or both. Enter 0 if there are none." : "Enter how many there are. Enter 0 if there are none.");
    const entries = [];
    if (nextFirst !== null) entries.push([line._id, { countedQty: nextFirst }]);
    if (nextSecond !== null) entries.push([units._id, { countedQty: nextSecond }]);
    return onSave(entries, { done: `${product.name} saved: ${total}` });
  };

  const takeOff = () =>
    onSave(
      product.lines.filter(isCounted).map((counted) => [counted._id, { clear: true }]),
      { done: `${product.name} is waiting to be counted again`, next: false }
    );

  return (
    <section className={styles.body}>
      <h2 className={styles.productName}>{product.name}</h2>
      <p className={styles.facts}>
        {product.barcodes[0] && <span>{product.barcodes[0]}</span>}
        {isPack && <span>{product.size} units in a pack</span>}
        {seesSystem && <span>System: {product.systemText}</span>}
      </p>
      {product.note && (
        <p className={`${styles.notice} ${styles.isWarning}`}>
          {product.note}. The system keeps one quantity for every location, so this count must include what is there too.
        </p>
      )}

      {wasCounted && (
        <>
          <p className={styles.already}>
            Already counted: <strong>{product.countText}</strong>
            <span>{[product.latest.countedBy, whenText(product.latest.countedAt)].filter(Boolean).join(", ")}</span>
          </p>
          <div className={styles.toggle}>
            <button type="button" className={adding ? "" : styles.isOn} aria-pressed={!adding} onClick={() => chooseAdding(false)}>Correct it</button>
            <button type="button" className={adding ? styles.isOn : ""} aria-pressed={adding} onClick={() => chooseAdding(true)}>Add more to it</button>
          </div>
        </>
      )}

      <QuantityBox
        label={isPack ? (adding ? "More full packs" : "Full packs") : adding ? "How many more" : "How many"}
        value={first}
        onChange={setFirst}
        inputRef={firstRef}
        onEnter={() => (isPack ? secondRef.current?.select() : save())}
      />
      {isPack && (
        <>
          <QuantityBox
            label={adding ? "More single units" : "Single units"}
            value={second}
            onChange={setSecond}
            inputRef={secondRef}
            onEnter={save}
          />
          <p className={styles.quiet}>Leave a box empty if somebody else is counting that part.</p>
        </>
      )}

      {adding && isValid && hasEntry && <p className={styles.result}>New total: <strong>{total}</strong></p>}
      {seesSystem && preview && (
        <p className={styles.result}>
          {preview.hasVariance ? (
            <strong className={preview.net > 0 ? styles.isOver : styles.isShort}>{differenceText({ ...preview, isPack })} against the system</strong>
          ) : (
            "Matches the system"
          )}
        </p>
      )}
      {error && <p className={`${styles.message} ${styles.isBad}`} role="alert">{error}</p>}

      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={onCancel}>Cancel</button>
        <button type="button" className={`${styles.button} ${styles.isMain}`} onClick={save} disabled={closed}>
          {from === "scan" ? "Save and scan next" : "Save"}
        </button>
      </div>
      {wasCounted && (
        <button type="button" className={`${styles.button} ${styles.isWide} ${styles.isDanger}`} onClick={takeOff} disabled={closed}>
          Take this count off
        </button>
      )}
    </section>
  );
}
