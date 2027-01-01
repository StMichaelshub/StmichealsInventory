/**
 * Counting stock on a phone: /stock-take-mobile/[id]
 *
 * A page of its own, without the app's menu. Staff sign in with their name and till PIN, scan products
 * or pick them from the list, type what is on the shelf, and send the count to the manager when they
 * are done, or part-way. It keeps working when the signal drops (lib/usePhoneCount.js).
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import Head from "next/head";
import MobileBarcodeScanner from "@/components/MobileBarcodeScanner";
import CountCard from "@/components/stock-take/CountCard";
import CountList, { FIRST_VIEW } from "@/components/stock-take/CountList";
import PhoneSignIn from "@/components/stock-take/PhoneSignIn";
import { countProducts, plural } from "@/components/stock-take/products";
import styles from "@/components/stock-take/phone.module.css";
import { showConfirmDialog } from "@/lib/dialogs";
import { barcodeKey } from "@/lib/stockTakeCounts";
import usePhoneCount from "@/lib/usePhoneCount";

function SyncNotice({ count }) {
  const { closed, online, waiting, sending } = count;
  if (closed) return <div className={`${styles.notice} ${styles.isBad}`}>This stock take is closed. Counts can no longer be changed.</div>;
  if (!online) {
    return (
      <div className={`${styles.notice} ${styles.isWarning}`}>
        No connection. Keep counting, and keep this page open: {waiting > 0 ? `${plural(waiting, "count")} will` : "counts"} send when the
        phone is back online.
      </div>
    );
  }
  if (waiting === 0) return null;
  return (
    <div className={styles.notice}>
      {sending ? `Sending ${plural(waiting, "count")}…` : `${plural(waiting, "count")} waiting to send.`}
      {!sending && <button type="button" onClick={count.sendWaiting}>Send now</button>}
    </div>
  );
}

function Shell({ title, children }) {
  return (
    <>
      <Head>
        <title>{title}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" key="viewport" />
      </Head>
      <div className={styles.page}>{children}</div>
    </>
  );
}

export default function PhoneStockTake() {
  const router = useRouter();
  const id = router.isReady ? String(router.query.id || "") : "";
  const count = usePhoneCount(id);
  const { session, stockTake, items, closed, message, setMessage, saveCounts, askForBarcode } = count;
  const seesSystem = Boolean(session?.seesSystem);

  const [tab, setTab] = useState("scan"); // scan | list
  const [listView, setListView] = useState(FIRST_VIEW);
  const listScroll = useRef(0);
  const [scanning, setScanning] = useState(false);
  const [open, setOpen] = useState(null); // { productId, from: "scan" | "list" }
  const [choices, setChoices] = useState([]); // product ids, when one barcode is on several
  const [lookingUp, setLookingUp] = useState(false);
  const [lastCode, setLastCode] = useState("");
  const [hint, setHint] = useState("");
  const [handing, setHanding] = useState(false);

  const products = useMemo(() => countProducts(items || []), [items]);
  const byId = useMemo(() => new Map(products.map((product) => [product.productId, product])), [products]);
  const byBarcode = useMemo(() => {
    const index = new Map();
    for (const product of products) {
      for (const key of product.barcodeKeys) index.set(key, [...(index.get(key) || []), product]);
    }
    return index;
  }, [products]);

  const total = products.length;
  const counted = products.filter((product) => product.isCounted).length;
  const started = products.filter((product) => product.isStarted).length;
  const notStarted = total - started;
  const mine = products.filter((product) => product.countedBy.includes(session?.staffName)).length;
  const active = open && byId.get(open.productId);

  // A product opens at its top. The list comes back where it was, to carry on down the shelf.
  const onList = !open && tab === "list";
  useLayoutEffect(() => {
    window.scrollTo(0, onList ? listScroll.current : 0);
  }, [open?.productId, onList]);

  const openProduct = (product, from) => {
    listScroll.current = from === "list" ? window.scrollY : 0;
    setChoices([]);
    setMessage(null);
    setOpen({ productId: product.productId, from });
  };

  const changeTab = (next) => {
    listScroll.current = 0;
    setTab(next);
  };

  const closeCard = () => {
    setOpen(null);
    setChoices([]);
  };

  const onScan = useCallback(
    async (code) => {
      setLastCode(code);
      let found = byBarcode.get(barcodeKey(code)) || [];
      if (found.length === 0) {
        // A barcode given to a product in the last few minutes is only known to the server
        setLookingUp(true);
        const itemIds = await askForBarcode(code);
        setLookingUp(false);
        found = products.filter((product) => product.lines.some((line) => itemIds.includes(String(line._id))));
      }
      if (found.length === 0) {
        setHint(`Not on this count: ${code}`);
        return;
      }
      setHint("");
      setScanning(false);
      setTab("scan");
      setMessage(null);
      if (found.length === 1) setOpen({ productId: found[0].productId, from: "scan" });
      else setChoices(found.map((product) => product.productId));
    },
    [byBarcode, products, askForBarcode, setMessage]
  );

  /** Saves, then goes back to where the counter was: the camera, or the list. */
  const save = (entries, text) => {
    saveCounts(entries);
    setListView((view) => ({ ...view, term: "" }));
    navigator.vibrate?.(40);
    closeCard();
    if (open?.from === "scan" && text.next !== false) {
      setHint(text.done);
      setScanning(true);
    } else setMessage({ tone: "success", text: text.done });
  };

  const send = async (zeroMissing = false, half = []) => {
    const confirmed = await showConfirmDialog(
      half.length > 0
        ? {
            title: "Some packs are half counted",
            message: "The side nobody counted will be sent as 0. If there is something there, go back and count it first.",
            details: half.slice(0, 8).map((product) => `${product.name}: ${product.missing} not counted`),
            tone: "danger",
            confirmLabel: "Send as 0",
            cancelLabel: "Go back",
          }
        : {
            title: notStarted > 0 ? `Send ${plural(started, "counted product")}?` : "Send the finished count?",
            message:
              notStarted > 0
                ? `They go to the manager to check. The ${notStarted} not counted ${notStarted === 1 ? "stays" : "stay"} here to count later, and their stock does not change.`
                : `All ${plural(total, "product")} go to the manager to check. Counting on this stock take then closes.`,
            tone: "info",
            confirmLabel: "Send to manager",
            cancelLabel: "Keep counting",
          }
    );
    if (!confirmed) return;

    setHanding(true);
    try {
      const sent = await count.sendToManager(zeroMissing);
      setMessage({
        tone: "success",
        text: sent.whole
          ? `Sent. The manager can check ${plural(sent.products, "product")} now (${sent.reference}).`
          : `Sent ${plural(sent.products, "product")} to the manager (${sent.reference}). ${sent.left} left to count.`,
      });
    } catch (error) {
      if (error.half) {
        setHanding(false);
        await send(true, error.half);
        return;
      }
      if (error.offline) setMessage({ tone: "error", text: "No connection. Send it when the phone is back online." });
      else count.failed(error);
    } finally {
      setHanding(false);
    }
  };

  if (!count.ready) return <Shell title="Stock take" />;

  if (!session) {
    return (
      <Shell title="Stock take sign-in">
        <PhoneSignIn id={id} notice={message?.text} onSignIn={count.signIn} />
      </Shell>
    );
  }

  if (!items) {
    return (
      <Shell title="Stock take">
        <div className={styles.center}>
          <p>{count.loadError || "Loading the list…"}</p>
          {count.loadError && (
            <div className={styles.actions}>
              <button type="button" className={styles.button} onClick={count.signOut}>Sign out</button>
              <button type="button" className={`${styles.button} ${styles.isMain}`} onClick={() => count.loadList()}>Try again</button>
            </div>
          )}
        </div>
      </Shell>
    );
  }

  const choiceProducts = choices.map((productId) => byId.get(productId)).filter(Boolean);

  return (
    <Shell title={`Stock take ${stockTake?.reference || ""}`}>
      <header className={styles.header}>
        <img src="/images/st-micheals-logo.png" alt="" />
        <div>
          <h1>{stockTake?.locationName}</h1>
          <p>{stockTake?.reference} · {session.staffName}</p>
        </div>
        <button type="button" onClick={count.signOut}>Sign out</button>
      </header>

      <div className={styles.progress} role="progressbar" aria-valuenow={counted} aria-valuemin={0} aria-valuemax={total}>
        <div style={{ width: `${total ? (counted / total) * 100 : 0}%` }} />
      </div>
      <p className={styles.tally}>
        <strong>{counted}</strong> of <strong>{total}</strong> counted
        {started > counted && `, ${started - counted} half counted`}
        <span>{total - counted} left</span>
      </p>

      <SyncNotice count={count} />
      {message && (
        <div className={`${styles.message} ${message.tone === "error" ? styles.isBad : styles.isGood}`} role="status">
          <span>{message.text}</span>
          <button type="button" onClick={() => setMessage(null)} aria-label="Close">×</button>
        </div>
      )}

      {active ? (
        <CountCard
          key={active.productId}
          product={active}
          from={open.from}
          seesSystem={seesSystem}
          closed={closed}
          onSave={save}
          onCancel={closeCard}
        />
      ) : choiceProducts.length > 0 ? (
        <section className={styles.body}>
          <h2 className={styles.heading}>This barcode is on {choiceProducts.length} products</h2>
          <p className={styles.quiet}>Which one are you counting?</p>
          <div className={styles.stack}>
            {choiceProducts.map((product) => (
              <button key={product.productId} type="button" className={styles.button} onClick={() => openProduct(product, "scan")}>
                {product.name}
              </button>
            ))}
            <button type="button" className={`${styles.button} ${styles.isQuiet}`} onClick={closeCard}>Cancel</button>
          </div>
        </section>
      ) : (
        <>
          <nav className={styles.tabs}>
            <button type="button" className={tab === "scan" ? styles.isOn : ""} onClick={() => changeTab("scan")}>Scan</button>
            <button type="button" className={tab === "list" ? styles.isOn : ""} onClick={() => changeTab("list")}>Products</button>
          </nav>

          {tab === "scan" ? (
            <section className={styles.body}>
              <button
                type="button"
                className={styles.scan}
                disabled={closed}
                onClick={() => {
                  setHint("");
                  setScanning(true);
                }}
              >
                <svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8v8M10 8v8M13 8v8M16 8v8" />
                </svg>
                Scan a product
              </button>
              <button type="button" className={`${styles.button} ${styles.isWide}`} onClick={() => changeTab("list")}>
                No barcode? Pick it from the list
              </button>
              <p className={styles.quiet}>You have counted {plural(mine, "product")}.</p>
            </section>
          ) : (
            <CountList
              products={products}
              view={listView}
              onView={setListView}
              staffName={session.staffName}
              seesSystem={seesSystem}
              isWaiting={(product) => product.lines.some((line) => count.isWaiting(line._id))}
              onOpen={(product) => openProduct(product, "list")}
            />
          )}

          {!closed && started > 0 && (
            <footer className={styles.footer}>
              <button
                type="button"
                className={`${styles.button} ${styles.isGo}`}
                disabled={handing || count.waiting > 0 || !count.online}
                onClick={() => send()}
              >
                {handing ? "Sending…" : notStarted === 0 ? "Send finished count to manager" : `Send ${started} counted to manager`}
              </button>
            </footer>
          )}
        </>
      )}

      {scanning && (
        <MobileBarcodeScanner
          onScan={onScan}
          onClose={() => {
            setScanning(false);
            setHint("");
          }}
          lastResult={lastCode}
          busy={lookingUp}
          hint={hint || `${counted} of ${total} counted`}
        />
      )}
    </Shell>
  );
}
