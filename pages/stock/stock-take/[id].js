// pages/stock/stock-take/[id].js
"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import Link from "next/link";
import Layout from "@/components/Layout";
import { Loader } from "@/components/ui";
import CountOnPhone from "@/components/stock-take/CountOnPhone";
import CountTable, { REASON_OPTIONS } from "@/components/stock-take/CountTable";
import CreateListDialog from "@/components/stock-take/CreateListDialog";
import PrintSheet from "@/components/stock-take/PrintSheet";
import { countProducts, plural } from "@/components/stock-take/products";
import useProgress from "@/lib/useProgress";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/format";
import { showConfirmDialog, showToast } from "@/lib/dialogs";
import { barcodeKey, isCounted, isOpenCount, tidyQuantity } from "@/lib/stockTakeCounts";
import { useAuth } from "@/lib/useAuth";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowLeft,
  faBalanceScale,
  faCheck,
  faCheckCircle,
  faClipboardList,
  faDownload,
  faExclamationTriangle,
  faPlay,
  faPlus,
  faPrint,
  faSave,
  faSearch,
  faSyncAlt,
  faThumbsUp,
  faTimes,
} from "@fortawesome/free-solid-svg-icons";

const STATUS_COLORS = {
  draft: "bg-gray-100 text-gray-700",
  "in-progress": "bg-blue-100 text-blue-800",
  completed: "bg-yellow-100 text-yellow-800",
  approved: "bg-green-100 text-green-800",
  cancelled: "bg-red-100 text-red-800",
};

/** How often an open count looks for counts made on phones. */
const REFRESH_EVERY_MS = 30 * 1000;

const NO_OPTIONS = { vendors: [], categories: [], otherLocations: [], here: "" };

const COUNT_FILTERS = {
  all: { label: "All products", test: () => true },
  pending: { label: "Not counted", test: (product) => !product.isCounted },
  counted: { label: "Counted", test: (product) => product.isCounted },
  over: { label: "Over (+)", test: (product) => product.hasVariance && product.net > 0 },
  short: { label: "Short (−)", test: (product) => product.hasVariance && product.net < 0 },
  match: { label: "Matches", test: (product) => product.isCounted && !product.hasVariance },
};

const REVIEW_FILTERS = [
  { key: "all", label: "All Items", test: () => true, accent: "border-sky-600 text-sky-700", fill: "bg-sky-50" },
  { key: "different", label: "Discrepancies", test: (product) => product.hasVariance, accent: "border-red-500 text-red-700", fill: "bg-red-50" },
  { key: "correct", label: "Correct", test: (product) => product.isCounted && !product.hasVariance, accent: "border-green-600 text-green-700", fill: "bg-green-50" },
  { key: "uncounted", label: "Uncounted", test: (product) => !product.isCounted, accent: "border-gray-600 text-gray-800", fill: "bg-gray-100" },
];

const notify = (tone, message) => showToast({ title: "Stock take", message, tone });

export default function StockTakeDetail() {
  const router = useRouter();
  const { id } = router.query;
  const { progress, start, onFetch, onProcess, complete } = useProgress();
  const { isAdmin, user } = useAuth();

  const [stockTake, setStockTake] = useState(null);
  const [locationNotes, setLocationNotes] = useState({});
  const [builderOptions, setBuilderOptions] = useState(NO_OPTIONS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [actionLoading, setActionLoading] = useState("");
  // What was typed here and not saved yet: line id -> { countedQty, reason, seen }
  const [pending, setPending] = useState({});
  const [isReview, setIsReview] = useState(false);
  const [search, setSearch] = useState("");
  const [countFilter, setCountFilter] = useState("all");
  const [reviewFilter, setReviewFilter] = useState("all");
  const [bulkReason, setBulkReason] = useState(REASON_OPTIONS[0]);
  const [showCreateList, setShowCreateList] = useState(false);
  const [addTerm, setAddTerm] = useState("");
  const [addResults, setAddResults] = useState([]);
  const [searching, setSearching] = useState(false);

  const status = stockTake?.status;
  // Anyone who does stock work can count while it is open. Once finished only an admin can correct it.
  const isOpen = isOpenCount(stockTake);
  const isEditable = isOpen || (isAdmin && ["completed", "approved"].includes(status));
  const isAdminEdit = isEditable && !isOpen;
  const isApplied = Boolean(stockTake?.adjustmentApplied);
  // Approving is for someone above the everyday staff role; the server checks this too
  const canApprove = Boolean(user?.role) && !["staff", "viewer"].includes(user.role);
  const hasItems = Boolean(stockTake?.items?.length);
  const hasPending = Object.keys(pending).length > 0;
  const isBusy = saving || Boolean(actionLoading);

  /** Takes a stock take from the server, unless a newer one has already arrived. */
  const receive = useCallback((data) => {
    if (data.stockTake) {
      setStockTake((current) =>
        current && String(current._id) === String(data.stockTake._id) && new Date(data.stockTake.updatedAt) < new Date(current.updatedAt)
          ? current
          : data.stockTake
      );
    }
    if (data.locationNotes) setLocationNotes(data.locationNotes);
    if (data.builderOptions) setBuilderOptions(data.builderOptions);
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setLoading(true);
      start();
      onFetch();
      const data = await (await fetch(`/api/stock-take/${id}`)).json();
      onProcess();
      if (data.success) {
        setPending({});
        receive(data);
      } else notify("danger", data.message || "Failed to load stock take");
    } catch {
      notify("danger", "Failed to load stock take");
    } finally {
      complete();
      setLoading(false);
    }
  }, [id, start, onFetch, onProcess, complete, receive]);

  useEffect(() => {
    load();
  }, [load]);

  // Opens for counting while it is open, and on the review once it is not (or when it closes, as when a
  // phone sends it to the manager)
  const loadedId = stockTake?._id;
  useEffect(() => {
    if (loadedId) setIsReview(!isOpen);
  }, [loadedId, isOpen]);

  // Counts made on phones appear here by themselves while the count is open
  const latest = useRef({});
  latest.current = { isBusy, updatedAt: stockTake?.updatedAt };
  useEffect(() => {
    if (!id || !isOpen) return undefined;
    const refresh = async () => {
      if (document.visibilityState !== "visible" || latest.current.isBusy) return;
      try {
        const since = new Date(latest.current.updatedAt).getTime();
        const data = await (await fetch(`/api/stock-take/${id}?since=${since}`)).json();
        if (data.success && !data.unchanged) receive(data);
      } catch {
        // No connection just now: the next one will do
      }
    };
    const timer = setInterval(refresh, REFRESH_EVERY_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [id, isOpen, receive]);

  // Closing the page with counts typed and not saved asks first
  useEffect(() => {
    if (!hasPending) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasPending]);

  // It closed (a phone sent it, or someone finished it) with counts typed here that can no longer be saved
  const unsaved = Object.keys(pending).length;
  useEffect(() => {
    if (!loadedId || isEditable || unsaved === 0) return;
    setPending({});
    notify("danger", `Counting has closed. ${plural(unsaved, "count")} typed here ${unsaved === 1 ? "was" : "were"} not saved: tell an admin, who can still correct it.`);
  }, [loadedId, isEditable, unsaved]);

  useEffect(() => {
    const query = addTerm.trim();
    if (!isEditable || query.length < 2) {
      setAddResults([]);
      setSearching(false);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        setSearching(true);
        const params = new URLSearchParams({ search: query, names: "true", stockManaged: "true", excludeChild: "true" });
        const res = await fetch(`/api/products?${params}`, { signal: controller.signal });
        const data = await res.json();
        const listed = new Set((stockTake?.items || []).map((item) => String(item.productId)));
        setAddResults((Array.isArray(data.data) ? data.data : []).filter((product) => !listed.has(String(product._id))).slice(0, 8));
      } catch (err) {
        if (err.name !== "AbortError") setAddResults([]);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [addTerm, isEditable, stockTake?.items]);

  /* ─── What the page shows ─────────────────────────────────────── */

  const products = useMemo(
    () =>
      countProducts(
        (stockTake?.items || []).map((item) => {
          const change = pending[item._id];
          return change ? { ...item, ...change, zeroed: "countedQty" in change ? false : item.zeroed } : item;
        })
      ),
    [stockTake?.items, pending]
  );

  const totals = useMemo(() => {
    const counted = products.filter((product) => product.isCounted).length;
    return {
      products: products.length,
      counted,
      half: products.filter((product) => product.isStarted && !product.isCounted).length,
      left: products.length - counted,
      percent: products.length ? Math.round((counted / products.length) * 100) : 0,
      different: products.filter((product) => product.hasVariance).length,
      value: products.reduce((sum, product) => sum + (product.isStarted ? product.value : 0), 0),
      // Below zero in the system, and nothing found on the shelf: Zero Uncounted sets these to 0 too
      belowZero: products.filter(({ main }) => isCounted(main) && main.systemQty < 0 && !(main.countedQty > 0) && !main.zeroed).length,
    };
  }, [products]);

  const shownProducts = useMemo(() => {
    if (isReview) return products.filter(REVIEW_FILTERS.find((filter) => filter.key === reviewFilter).test);
    const term = search.trim().toLowerCase();
    return products.filter(
      (product) =>
        COUNT_FILTERS[countFilter].test(product) &&
        (!term || product.name.toLowerCase().includes(term) || product.barcodeKeys.some((key) => key.includes(barcodeKey(term))))
    );
  }, [products, isReview, reviewFilter, countFilter, search]);

  const elsewhere = products.filter((product) => locationNotes[product.productId]).length;

  /* ─── Changing it ─────────────────────────────────────────────── */

  const changeLine = (line, change) =>
    setPending((current) => ({ ...current, [line._id]: { ...current[line._id], ...change } }));

  const onCount = (line, countedQty) => {
    const saved = stockTake.items.find((item) => item._id === line._id);
    changeLine(line, { countedQty, seen: pending[line._id]?.seen ?? saved.countedAt });
  };

  const onReason = (product, reason) => product.lines.filter(isCounted).forEach((line) => changeLine(line, { reason }));

  const put = async (body) => {
    const res = await fetch(`/api/stock-take/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.json();
  };

  const save = async () => {
    setSaving(true);
    try {
      const sent = pending;
      const data = await put({
        action: "update-counts",
        items: Object.entries(sent).map(([_id, { countedQty, reason, seen }]) => ({ _id, countedQty, reason, seen })),
      });
      if (!data.success) return notify("danger", data.message);
      receive(data);
      // What was typed again while this was on its way stays to be saved
      setPending((current) => Object.fromEntries(Object.entries(current).filter(([key, change]) => change !== sent[key])));
      if (data.kept?.length > 0) notify("danger", data.kept.join(". "));
      else notify("success", data.message);
    } catch {
      notify("danger", "Failed to save. Check the connection and try again.");
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  /** Runs an action, asking first when it needs it. True when it worked. */
  const act = async (action, { ask, ...body } = {}) => {
    if (ask && !(await showConfirmDialog(ask))) return false;
    setActionLoading(action);
    try {
      const data = await put({ action, ...body });
      if (!data.success) {
        notify("danger", data.message);
        return false;
      }
      receive(data);
      notify("success", data.message);
      return true;
    } catch {
      notify("danger", "That did not go through. Check the connection and try again.");
      return false;
    } finally {
      setActionLoading("");
    }
  };

  const addProduct = async (productId) => {
    if (!(await act("add-items", { productIds: [productId] }))) return;
    setAddTerm("");
    setAddResults([]);
  };

  const createList = async (filters) => {
    const ask = hasItems && {
      title: "Replace the current list?",
      message: "The products on this stock take, and any counts already made, will be replaced.",
      tone: "warning",
      confirmLabel: "Replace list",
      cancelLabel: "Keep current list",
    };
    if (!(await act("create-list", { ...filters, ask }))) return;
    setPending({});
    setShowCreateList(false);
  };

  const clearList = async () => {
    const cleared = await act("clear-list", {
      ask: {
        title: "Clear this list?",
        message: "All products and counts on this stock take will be removed.",
        tone: "danger",
        confirmLabel: "Clear list",
        cancelLabel: "Keep list",
      },
    });
    if (cleared) setPending({});
  };

  const zeroAll = async () => {
    const zeroed = await act("zero-all", {
      ask: {
        title: "Set every count to 0?",
        message: isApplied
          ? "Stock was already adjusted from this count, so stock of every product on it becomes 0 straight away."
          : "Every product on this stock take is counted as 0. When it is applied, their stock becomes exactly 0.",
        tone: "danger",
        confirmLabel: "Set all to 0",
        cancelLabel: "Keep counts",
      },
    });
    if (zeroed) setPending({});
  };

  const zeroUncounted = () =>
    act("zero-uncounted", {
      ask: {
        title: "Set what was not counted to 0?",
        message:
          "Everything not counted, and anything whose stock has gone below zero, is set to 0. When the stock take is applied their stock becomes exactly 0, even if some sold in the meantime.",
        tone: "warning",
        confirmLabel: "Set to 0",
        cancelLabel: "Go back",
      },
    });

  const removeUncounted = () =>
    act("remove-uncounted", {
      ask: {
        title: "Remove what was not counted?",
        message: "Products nobody counted are taken off this stock take, and their stock does not change.",
        tone: "danger",
        confirmLabel: "Remove",
        cancelLabel: "Keep them",
      },
    });

  const completeCount = () =>
    act("complete", {
      ask: {
        title: "Complete stock take?",
        message: "Counting closes, and it waits for approval. Check the discrepancies first.",
        tone: "warning",
        confirmLabel: "Complete stock take",
        cancelLabel: "Keep reviewing",
      },
    });

  const applyAdjustments = () =>
    act("apply-adjustments", {
      ask: {
        title: "Adjust stock?",
        message: `Stock changes for ${plural(totals.different, "product")} by the difference this count found. Sales and deliveries since the count are kept.`,
        tone: "danger",
        confirmLabel: "Adjust stock",
        cancelLabel: "Cancel",
      },
    });

  const cancelStockTake = () =>
    act("cancel", {
      ask: {
        title: "Cancel stock take?",
        message: "Counting stops and stock does not change. It cannot be opened again.",
        tone: "danger",
        confirmLabel: "Cancel stock take",
        cancelLabel: "Keep stock take",
      },
    });

  const applyReasonToAll = () => {
    const different = products.filter((product) => product.hasVariance);
    if (different.length === 0) return notify("danger", "There are no discrepancies to give a reason for");
    different.forEach((product) => onReason(product, bulkReason));
    return notify("success", `Reason set for ${plural(different.length, "product")}. Press Save to keep it.`);
  };

  const exportCsv = () =>
    downloadCsv(`stock-take-${stockTake.reference}.csv`, [
      ["Product", "Barcode", "System", "Counted", "Difference (units)", "Difference value", "Status", "Counted by", "Reason", "Notes"],
      ...products.map((product) => [
        product.name,
        product.barcodes.join(" "),
        product.systemText,
        product.countText,
        product.isStarted ? tidyQuantity(product.net * (product.isPack ? product.size : 1)) : "",
        product.isStarted ? product.value.toFixed(2) : "",
        product.isCounted ? "Counted" : product.isStarted ? "Half counted" : "Not counted",
        [...new Set(product.countedBy)].join(", "),
        product.hasVariance ? product.lines.map((line) => line.reason).find(Boolean) || "" : "",
        [locationNotes[product.productId], ...new Set(product.lines.map((line) => line.notes))].filter(Boolean).join(". "),
      ]),
    ]);

  /* ─── The page ────────────────────────────────────────────────── */

  if (loading) {
    return (
      <Layout>
        <div className="min-h-screen flex items-center justify-center">
          <Loader size="lg" text="Loading stock take..." progress={progress} />
        </div>
      </Layout>
    );
  }

  if (!stockTake) {
    return (
      <Layout>
        <div className="page-container">
          <div className="page-content text-center py-20">
            <p className="text-gray-600 text-lg">Stock take not found</p>
            <button onClick={() => router.push("/stock/stock-take")} className="btn-action-primary mt-4">
              Back to Stock Takes
            </button>
          </div>
        </div>
      </Layout>
    );
  }

  const button = "flex items-center gap-2 text-sm disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <Layout>
      <div className="page-container">
        <div className="page-content">
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 mb-6">
            <div className="min-w-0">
              <Link href="/stock/stock-take" className="text-blue-700 hover:text-blue-800 text-sm mb-2 inline-flex items-center gap-1">
                <FontAwesomeIcon icon={faArrowLeft} className="w-3 h-3" /> Back to Stock Takes
              </Link>
              <h1 className="page-title">{stockTake.title}</h1>
              <div className="flex flex-wrap items-center gap-3 mt-2 text-sm text-gray-600">
                <span className="font-mono text-blue-700 bg-blue-50 px-2 py-0.5 rounded">{stockTake.reference}</span>
                <span className={`inline-flex px-2 py-0.5 rounded text-xs font-medium ${STATUS_COLORS[status]}`}>{status}</span>
                <span>{stockTake.locationName}</span>
                <span>Created {new Date(stockTake.createdAt).toLocaleDateString("en-GB")} by {stockTake.createdBy}</span>
              </div>
              {stockTake.description && <p className="text-sm text-gray-600 mt-1">{stockTake.description}</p>}
              {stockTake.sentFrom && (
                <Link href={`/stock/stock-take/${stockTake.sentFrom}`} className="mt-1 inline-block text-sm text-blue-700 underline">
                  Open the stock take it came from
                </Link>
              )}
              {!stockTake.sentFrom && stockTake.sentAt && (
                <p className="text-sm text-gray-600 mt-1">
                  Sent from a phone by {stockTake.sentBy} on {new Date(stockTake.sentAt).toLocaleString("en-GB")}
                </p>
              )}
              {stockTake.sentParts?.length > 0 && (
                <p className="text-sm text-gray-600 mt-1">
                  Already sent from a phone:{" "}
                  {stockTake.sentParts.map((part, index) => (
                    <span key={part.stockTake}>
                      {index > 0 && ", "}
                      <Link href={`/stock/stock-take/${part.stockTake}`} className="text-blue-700 underline">{part.reference}</Link>{" "}
                      ({plural(part.products, "product")} by {part.by})
                    </span>
                  ))}
                </p>
              )}
              {isAdminEdit && (
                <p className="mt-2 inline-block rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900">
                  This stock take is {status}. As an admin you can still correct it.{" "}
                  {isApplied ? "Stock follows as soon as you save." : "Your corrections are used when stock is adjusted."}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2 lg:justify-end">
              {isEditable && hasPending && (
                <button onClick={save} disabled={isBusy} className={`btn-action-success ${button}`}>
                  <FontAwesomeIcon icon={faSave} className="w-3.5 h-3.5" />
                  {saving ? "Saving..." : `Save (${Object.keys(pending).length})`}
                </button>
              )}
              {isOpen && hasItems && <CountOnPhone stockTake={stockTake} className={`btn-action ${button}`} />}
              {isEditable && hasItems && !isReview && (
                <button onClick={() => setIsReview(true)} className={`btn-action-primary ${button}`}>
                  <FontAwesomeIcon icon={faCheck} className="w-3.5 h-3.5" />
                  Review Stocktake
                </button>
              )}
              {isEditable && hasItems && isReview && (
                <button onClick={() => setIsReview(false)} className={`btn-action ${button}`}>
                  <FontAwesomeIcon icon={faPlay} className="w-3.5 h-3.5" />
                  {isOpen ? "Resume" : "Edit Counts"}
                </button>
              )}
              {status === "draft" && hasItems && !isReview && (
                <button onClick={() => act("start")} disabled={isBusy} className={`btn-action-primary ${button}`}>
                  <FontAwesomeIcon icon={faPlay} className="w-3.5 h-3.5" />
                  Start Counting
                </button>
              )}
              {isAdmin && isEditable && !isReview && (
                <button onClick={zeroAll} disabled={isBusy} className={`btn-action btn-action-danger ${button}`}>
                  <FontAwesomeIcon icon={faExclamationTriangle} className="w-3.5 h-3.5" />
                  {actionLoading === "zero-all" ? "Zeroing..." : "Zero All Stock"}
                </button>
              )}
              {isAdmin && isReview && status === "in-progress" && hasItems && (
                <button
                  onClick={completeCount}
                  disabled={isBusy || hasPending || totals.left > 0}
                  title={hasPending ? "Save your changes first" : totals.left > 0 ? "Count, zero or remove what is not counted first" : undefined}
                  className={`btn-action-primary ${button}`}
                >
                  <FontAwesomeIcon icon={faCheck} className="w-3.5 h-3.5" />
                  Complete Stocktake
                </button>
              )}
              {status === "completed" && canApprove && (
                <button onClick={() => act("approve")} disabled={isBusy || hasPending} className={`btn-action-success ${button}`}>
                  <FontAwesomeIcon icon={faThumbsUp} className="w-3.5 h-3.5" />
                  Approve
                </button>
              )}
              {status === "approved" && !isApplied && canApprove && (
                <button onClick={applyAdjustments} disabled={isBusy || hasPending} className={`btn-action-primary ${button}`}>
                  <FontAwesomeIcon icon={faSyncAlt} className="w-3.5 h-3.5" />
                  Apply Adjustments
                </button>
              )}
              {isApplied && (
                <span className="inline-flex items-center gap-1 text-green-800 bg-green-50 px-3 py-2 rounded-lg text-sm font-medium border border-green-300">
                  <FontAwesomeIcon icon={faCheckCircle} className="w-4 h-4" />
                  Adjustments Applied
                </span>
              )}
              {hasItems && (
                <>
                  <button onClick={() => window.print()} className={`btn-action ${button}`}>
                    <FontAwesomeIcon icon={faPrint} className="w-3.5 h-3.5" />
                    {isReview ? "Print Result" : "Print Count Sheet"}
                  </button>
                  <button onClick={exportCsv} className={`btn-action ${button}`}>
                    <FontAwesomeIcon icon={faDownload} className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                </>
              )}
              {canApprove && !isReview && !isApplied && ["draft", "in-progress", "completed"].includes(status) && (
                <button onClick={cancelStockTake} disabled={isBusy} className={`btn-action btn-action-danger ${button}`}>
                  <FontAwesomeIcon icon={faTimes} className="w-3.5 h-3.5" />
                  Cancel
                </button>
              )}
            </div>
          </div>

          {isEditable && !isReview && (
            <div className="content-card mb-6">
              <div className="flex flex-col xl:flex-row gap-4 xl:items-start xl:justify-between">
                <div className="flex-1">
                  <div className="relative">
                    <FontAwesomeIcon icon={faSearch} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 w-4 h-4" />
                    <input
                      type="text"
                      value={addTerm}
                      onChange={(event) => setAddTerm(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && addResults[0]) {
                          event.preventDefault();
                          addProduct(addResults[0]._id);
                        }
                      }}
                      placeholder="Search for products to add by name or barcode..."
                      className="form-input !pl-12"
                    />
                    {addTerm.trim().length >= 2 && (
                      <div className="absolute z-20 mt-2 w-full overflow-hidden rounded-xl border border-gray-200 bg-white shadow-lg">
                        {addResults.length === 0 ? (
                          <div className="px-4 py-3 text-sm text-gray-600">
                            {searching ? "Searching products..." : "No other products match. They may already be on the list."}
                          </div>
                        ) : (
                          addResults.map((product) => (
                            <button
                              key={product._id}
                              type="button"
                              onClick={() => addProduct(product._id)}
                              className="flex w-full items-center justify-between gap-3 border-b border-gray-100 px-4 py-3 text-left hover:bg-gray-50 last:border-b-0"
                            >
                              <span>
                                <span className="block font-medium text-gray-900">{product.name}</span>
                                <span className="block text-xs text-gray-600">{product.barcode || "No barcode"}</span>
                              </span>
                              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700">
                                <FontAwesomeIcon icon={faPlus} className="w-3 h-3" />
                                Add
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                  <p className="mt-2 text-sm text-gray-600">
                    Add one product from search, or use Create List for everything kept at {stockTake.locationName}. Let the tills finish syncing their
                    sales before you count.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 xl:justify-end">
                  <button
                    onClick={clearList}
                    disabled={!hasItems || isBusy || isApplied}
                    title={isApplied ? "Stock was already adjusted from this list" : undefined}
                    className={`btn-action ${button}`}
                  >
                    <FontAwesomeIcon icon={faTimes} className="w-3.5 h-3.5" />
                    Clear List
                  </button>
                  <button
                    onClick={() => setShowCreateList(true)}
                    disabled={isBusy || isApplied}
                    title={isApplied ? "Stock was already adjusted from this list" : undefined}
                    className={`btn-action-primary ${button}`}
                  >
                    <FontAwesomeIcon icon={faClipboardList} className="w-3.5 h-3.5" />
                    Create List
                  </button>
                </div>
              </div>
            </div>
          )}

          {elsewhere > 0 && isOpen && (
            <p className="mb-6 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <strong>{plural(elsewhere, "product")} here {elsewhere === 1 ? "is" : "are"} also kept at another location.</strong> The system keeps
              one quantity for every location, so count {elsewhere === 1 ? "it" : "them"} in each place and enter the total.
            </p>
          )}

          {!hasItems && !isReview ? (
            <div className="content-card py-14">
              <div className="grid gap-10 text-center md:grid-cols-2">
                {[
                  [faClipboardList, "Create a list", `Lists every product kept at ${stockTake.locationName}. You can narrow it by vendor or category.`],
                  [faSearch, "Search products", "Search by name or barcode to add only the products you want to count."],
                ].map(([icon, title, text]) => (
                  <div key={title}>
                    <FontAwesomeIcon icon={icon} className="mb-4 h-10 w-10 text-gray-400" />
                    <h2 className="text-xl font-semibold text-gray-800">{title}</h2>
                    <p className="mt-2 text-sm text-gray-600">{text}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              {isReview ? (
                <>
                  <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
                    {REVIEW_FILTERS.map((card) => (
                      <button
                        key={card.key}
                        type="button"
                        onClick={() => setReviewFilter(card.key)}
                        aria-pressed={reviewFilter === card.key}
                        className={`rounded-xl border-2 px-4 py-4 text-center transition hover:shadow-md ${card.accent} ${
                          reviewFilter === card.key ? `${card.fill} shadow-md` : "bg-white"
                        }`}
                      >
                        <span className="block text-3xl font-semibold">{products.filter(card.test).length}</span>
                        <span className="mt-1 block text-sm font-semibold text-gray-700">{card.label}</span>
                        <span className="mt-1 block text-xs text-gray-600">{reviewFilter === card.key ? "Shown below" : "Show"}</span>
                      </button>
                    ))}
                  </div>
                  {isEditable && (
                    <div className="content-card mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <label htmlFor="bulk-reason" className="text-sm font-medium text-gray-700">One reason for every discrepancy</label>
                        <select id="bulk-reason" value={bulkReason} onChange={(event) => setBulkReason(event.target.value)} className="form-select w-full sm:w-52">
                          {REASON_OPTIONS.map((reason) => (
                            <option key={reason} value={reason}>{reason}</option>
                          ))}
                        </select>
                        <button onClick={applyReasonToAll} disabled={totals.different === 0} className={`btn-action ${button}`}>Apply To All</button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button onClick={zeroUncounted} disabled={isBusy || hasPending || (totals.left === 0 && totals.belowZero === 0)} className={`btn-action ${button}`}>
                          Zero Uncounted
                        </button>
                        <button
                          onClick={removeUncounted}
                          disabled={isBusy || hasPending || products.every((product) => product.isStarted)}
                          className={`btn-action ${button}`}
                        >
                          Remove Uncounted
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
                    {[
                      ["Products", totals.products],
                      ["Counted", totals.counted],
                      ["Half counted", totals.half],
                      ["Different", totals.different],
                      ["Difference value", `${totals.value < 0 ? "−" : totals.value > 0 ? "+" : ""}${formatCurrency(Math.abs(totals.value))}`],
                    ].map(([label, value]) => (
                      <div key={label} className="bg-white border border-gray-200 rounded-lg p-3 text-center last:col-span-2 md:last:col-span-1">
                        <div className="text-lg font-bold text-gray-900">{value}</div>
                        <div className="text-xs text-gray-600 mt-0.5">{label}</div>
                      </div>
                    ))}
                  </div>
                  <div className="mb-6">
                    <div className="flex items-center justify-between mb-1 text-sm text-gray-600">
                      <span>Counting progress</span>
                      <span className="font-medium text-gray-800">{totals.counted} of {totals.products} ({totals.percent}%)</span>
                    </div>
                    <div className="theme-progress-track h-2.5">
                      <div
                        className={`h-2.5 rounded-full transition-all duration-500 ${totals.percent === 100 ? "theme-progress-fill-success" : "theme-progress-fill"}`}
                        style={{ width: `${totals.percent}%` }}
                      />
                    </div>
                  </div>
                  <div className="content-card mb-4 flex flex-col md:flex-row gap-3">
                    <div className="relative flex-1">
                      <FontAwesomeIcon icon={faSearch} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 w-4 h-4" />
                      <input
                        type="text"
                        placeholder="Find a product on this list..."
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        className="form-input !pl-12"
                      />
                    </div>
                    <select value={countFilter} onChange={(event) => setCountFilter(event.target.value)} aria-label="Show" className="form-select w-full md:w-48">
                      {Object.entries(COUNT_FILTERS).map(([key, filter]) => (
                        <option key={key} value={key}>{filter.label}</option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              <div className="content-card overflow-x-auto">
                <p className="mb-3 text-sm text-gray-600">{plural(shownProducts.length, "product")} shown</p>
                {shownProducts.length > 0 ? (
                  <CountTable
                    products={shownProducts}
                    locationNotes={locationNotes}
                    isReview={isReview}
                    isEditable={isEditable}
                    onCount={onCount}
                    onReason={onReason}
                  />
                ) : (
                  <div className="text-center py-12 text-gray-600">
                    <FontAwesomeIcon icon={faBalanceScale} className="w-10 h-10 mb-3 text-gray-400" />
                    <p>{products.length === 0 ? "There are no products on this stock take" : "No products in this group"}</p>
                  </div>
                )}
              </div>
            </>
          )}

          {showCreateList && (
            <CreateListDialog
              options={builderOptions}
              isBusy={actionLoading === "create-list"}
              onCreate={createList}
              onClose={() => setShowCreateList(false)}
            />
          )}
          {hasItems && <PrintSheet stockTake={stockTake} products={products} withResults={isReview} locationNotes={locationNotes} />}
        </div>
      </div>
    </Layout>
  );
}
