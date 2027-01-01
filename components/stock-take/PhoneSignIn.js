import { useEffect, useState } from "react";
import styles from "./phone.module.css";
import { loadCounters } from "@/lib/usePhoneCount";

const PIN_LENGTH = 4;
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"];

/** Pick your name, then type your till PIN. It signs in on the fourth digit. */
export default function PhoneSignIn({ id, notice, onSignIn }) {
  const [staff, setStaff] = useState(null);
  const [stockTake, setStockTake] = useState(null);
  const [staffId, setStaffId] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState(notice || "");
  const [checking, setChecking] = useState(false);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!id) return undefined;
    let cancelled = false;
    loadCounters(id)
      .then((data) => {
        if (cancelled) return;
        setStaff(data.staff);
        setStockTake(data.stockTake);
      })
      .catch((failure) => {
        if (!cancelled) setError(failure.message);
      });
    return () => {
      cancelled = true;
    };
  }, [id, tries]);

  const press = async (key) => {
    setError("");
    if (key === "C") return setPin("");
    if (key === "⌫") return setPin(pin.slice(0, -1));
    if (!staffId) return setError("Select your name first.");
    if (pin.length >= PIN_LENGTH) return undefined;
    const next = pin + key;
    setPin(next);
    if (next.length < PIN_LENGTH) return undefined;
    setChecking(true);
    try {
      await onSignIn(staffId, next);
    } catch (failure) {
      setError(failure.message);
      setPin("");
      setChecking(false);
    }
    return undefined;
  };

  return (
    <main className={styles.signIn}>
      { }
      <img src="/images/st-micheals-logo.png" alt="St Michael's" />
      <h1>Stock take</h1>
      <p className={styles.quiet}>{stockTake ? `${stockTake.locationName} · ${stockTake.reference}` : "Count stock on your phone"}</p>

      {error && <p className={`${styles.message} ${styles.isBad}`} role="alert">{error}</p>}

      {staff ? (
        <>
          <label className={styles.field}>
            Your name
            <select
              value={staffId}
              onChange={(event) => {
                setStaffId(event.target.value);
                setPin("");
                setError("");
              }}
            >
              <option value="">Select your name</option>
              {staff.map((member) => (
                <option key={member._id} value={member._id}>{member.name}</option>
              ))}
            </select>
          </label>
          {staff.length === 0 && <p className={styles.quiet}>No staff work at this location yet. Ask an admin to add you.</p>}

          <p className={styles.fieldLabel}>Your till PIN</p>
          <div className={styles.dots} aria-label={`${pin.length} of ${PIN_LENGTH} digits entered`}>
            {Array.from({ length: PIN_LENGTH }, (_, index) => (
              <span key={index} className={pin.length > index ? styles.isOn : ""} />
            ))}
          </div>
          <div className={styles.keypad}>
            {KEYS.map((key) => (
              <button
                key={key}
                type="button"
                disabled={checking}
                className={key === "C" ? styles.isClear : key === "⌫" ? styles.isErase : ""}
                aria-label={key === "C" ? "Clear" : key === "⌫" ? "Delete last digit" : key}
                onClick={() => press(key)}
              >
                {key}
              </button>
            ))}
          </div>
          <p className={styles.quiet}>{checking ? "Signing in…" : "The same PIN you use on the till."}</p>
        </>
      ) : error ? (
        <button
          type="button"
          className={`${styles.button} ${styles.isWide}`}
          onClick={() => {
            setError("");
            setTries(tries + 1);
          }}
        >
          Try again
        </button>
      ) : (
        <p className={styles.quiet}>Loading…</p>
      )}
    </main>
  );
}
