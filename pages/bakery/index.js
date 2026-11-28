import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Layout from "@/components/Layout";
import Loader from "@/components/Loader";
import { useDialog } from "@/components/DialogProvider";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getTodayDateKey } from "@/lib/dateFilter";
import { CheckCircle2, ClipboardList, Flame, MapPin, PackageMinus, Plus, RefreshCw, Trash2, X, XCircle } from "lucide-react";

const LOSS_REASONS = ["Damaged", "Stale / expired", "Burnt", "Other"];
const TABS = [
  { key: "sheet", label: "Day record" },
  { key: "baking", label: "Baking batch" },
  { key: "losses", label: "Losses" },
];
const MAX_OPTIONS = 60;

const newRequestId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `bakery-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const qty = (value) => formatNumber(value || 0, { maximumFractionDigits: 2 });
const time = (value) =>
  value ? new Date(value).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }) : "";
const emptyLine = (product = null) => ({ key: newRequestId(), product, qty: "" });
const emptyLossLine = () => ({ ...emptyLine(), reason: "Damaged", notes: "" });

async function callApi(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) {
    throw new Error(data.message || data.error || "Something went wrong. Please try again.");
  }
  return data;
}

function ProductOption({ product, onPick }) {
  return (
    <li>
      <button
        type="button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onPick(product)}
        className="block w-full px-3 py-2 text-left text-sm hover:bg-amber-50"
      >
        <span className="block font-medium text-gray-900">{product.name}</span>
        <span className="block text-xs text-gray-500">
          {product.category || "No category"} ·{" "}
          <span className={product.costPrice ? "" : "font-semibold text-amber-700"}>
            {product.costPrice ? `Cost ${formatCurrency(product.costPrice)}` : "No cost price"}
          </span>{" "}
          · {qty(product.quantity)} in stock
          {!product.onTill && <span className="text-blue-700"> · not on the till yet</span>}
        </span>
      </button>
    </li>
  );
}

/** Picks one product straight from the product list (search is optional). */
function ProductPicker({ products, recentIds, value, onChange, locationName, categoryLabel, emptyMessage }) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);

  const recent = useMemo(() => {
    const ids = new Set(recentIds);
    return products.filter((product) => ids.has(product._id));
  }, [products, recentIds]);

  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return products;
    return products.filter((product) =>
      [product.name, product.barcode, product.category].some((field) => String(field || "").toLowerCase().includes(term))
    );
  }, [products, search]);

  if (value) {
    return (
      <div className="rounded-lg border border-gray-300 bg-white px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-gray-900">{value.name}</p>
            <p className="text-xs text-gray-500">
              Cost {formatCurrency(value.costPrice || 0)} · In stock {qty(value.quantity)}
              {value.category ? ` · ${value.category}` : ""}
            </p>
          </div>
          <button type="button" onClick={() => onChange(null)} className="text-gray-400 hover:text-gray-700" aria-label="Change product">
            <X className="h-4 w-4" />
          </button>
        </div>
        {!value.costPrice && (
          <p className="mt-1 text-xs font-medium text-amber-700">No cost price set, so it&apos;s valued at ₦0. Set it in Products.</p>
        )}
        {!value.onTill && (
          <p className="mt-1 text-xs text-blue-700">Not on the {locationName} till yet. Saving adds it there.</p>
        )}
      </div>
    );
  }

  const searching = search.trim().length > 0;
  const shown = matches.slice(0, MAX_OPTIONS);
  return (
    <div className="relative">
      <input
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={`Choose a ${categoryLabel} product (tap or type)…`}
        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
      />
      {open && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-gray-200 bg-white shadow-lg">
          {!searching && recent.length > 0 && (
            <>
              <li className="px-3 pt-2 text-xs font-semibold uppercase text-gray-400">Baked recently</li>
              {recent.map((product) => (
                <ProductOption key={`recent-${product._id}`} product={product} onPick={(picked) => { onChange(picked); setSearch(""); setOpen(false); }} />
              ))}
              <li className="px-3 pt-2 text-xs font-semibold uppercase text-gray-400">All products</li>
            </>
          )}
          {shown.map((product) => (
            <ProductOption key={product._id} product={product} onPick={(picked) => { onChange(picked); setSearch(""); setOpen(false); }} />
          ))}
          {shown.length === 0 && (
            <li className="px-3 py-3 text-sm text-gray-500">
              {searching ? `No ${categoryLabel} product matches "${search}".` : emptyMessage || `No ${categoryLabel} products yet.`}
            </li>
          )}
          {matches.length > shown.length && (
            <li className="px-3 py-2 text-xs text-gray-500">Showing {shown.length} of {matches.length}. Type to narrow the list.</li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Rows of product + quantity, with optional extra fields per row. */
function LineEditor({ lines, setLines, showValue = false, extra, ...pickerProps }) {
  const update = (key, patch) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  return (
    <div className="space-y-3">
      {lines.map((line) => {
        const lineValue = Number(line.qty || 0) * Number(line.product?.costPrice || 0);
        return (
          <div key={line.key} className="grid grid-cols-1 gap-2 rounded-xl border border-gray-100 bg-gray-50 p-3 md:grid-cols-[minmax(0,2fr)_110px_auto] md:items-start">
            <ProductPicker
              {...pickerProps}
              value={line.product}
              onChange={(product) => update(line.key, { product })}
            />
            <input
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              placeholder="Qty"
              value={line.qty}
              onChange={(event) => update(line.key, { qty: event.target.value })}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            <div className="flex items-center justify-between gap-3 md:justify-end md:pt-2">
              {showValue && <span className="text-sm font-semibold text-gray-700">{formatCurrency(lineValue)}</span>}
              {lines.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLines((current) => current.filter((entry) => entry.key !== line.key))}
                  className="rounded-lg p-2 text-gray-400 hover:bg-red-50 hover:text-red-600"
                  aria-label="Remove line"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
            {extra && <div className="md:col-span-3">{extra(line, (patch) => update(line.key, patch))}</div>}
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => setLines((current) => [...current, emptyLine()])}
        className="inline-flex items-center gap-1 text-sm font-semibold text-amber-700 hover:text-amber-800"
      >
        <Plus className="h-4 w-4" /> Add another product
      </button>
    </div>
  );
}

/** One-tap buttons for the bread baked recently: fills an empty row or adds one. */
function QuickAdd({ products, recentIds, lines, setLines }) {
  const recent = useMemo(() => {
    const ids = new Set(recentIds);
    return products.filter((product) => ids.has(product._id));
  }, [products, recentIds]);
  if (!recent.length) return null;

  const inUse = new Set(lines.map((line) => line.product?._id).filter(Boolean));
  const add = (product) =>
    setLines((current) => {
      const emptyIndex = current.findIndex((line) => !line.product);
      if (emptyIndex >= 0) return current.map((line, index) => (index === emptyIndex ? { ...line, product } : line));
      return [...current, emptyLine(product)];
    });

  return (
    <div className="flex flex-wrap gap-2">
      {recent.map((product) => (
        <button
          key={product._id}
          type="button"
          disabled={inUse.has(product._id)}
          onClick={() => add(product)}
          className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:cursor-default disabled:opacity-40"
        >
          <Plus className="h-3 w-3" /> {product.name}
        </button>
      ))}
    </div>
  );
}

function SummaryCard({ label, value, hint, accent }) {
  return (
    <div className={`content-card border-l-4 p-4 ${accent}`}>
      <p className="text-xs font-semibold uppercase text-gray-500">{label}</p>
      <p className="mt-1 text-xl font-bold text-gray-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

const STATUS_STYLES = {
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-700",
};
const STATUS_LABELS = { pending: "Waiting for admin", approved: "Approved", rejected: "Rejected" };

function StatusBadge({ status }) {
  return (
    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[status] || "bg-gray-100 text-gray-600"}`}>
      {STATUS_LABELS[status] || status}
    </span>
  );
}

export default function BakeryPage() {
  const { confirm, prompt, toast } = useDialog();
  const [dayKey, setDayKey] = useState(getTodayDateKey());
  const [tab, setTab] = useState("sheet");
  const [data, setData] = useState(null);
  const [products, setProducts] = useState([]);
  const [recentIds, setRecentIds] = useState([]);
  const [productInfo, setProductInfo] = useState({ categoryLabel: "Pastry", message: "" });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);

  const [bakingLines, setBakingLines] = useState([emptyLine()]);
  const [bakingNotes, setBakingNotes] = useState("");
  const [lossLines, setLossLines] = useState([emptyLossLine()]);
  const requestIds = useRef({});

  const notify = useCallback(
    (tone, message, title) => toast({ title: title || (tone === "error" ? "Couldn't save" : "Saved"), message, tone }),
    [toast]
  );

  // One request id per form submission, so a double tap saves once; reset when the form is cleared.
  const requestIdFor = (form) => {
    if (!requestIds.current[form]) requestIds.current[form] = newRequestId();
    return requestIds.current[form];
  };
  const clearRequestId = (form) => {
    delete requestIds.current[form];
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [day, list] = await Promise.all([callApi(`/api/bakery?date=${dayKey}`), callApi("/api/bakery/products")]);
      setData(day);
      setProducts(list.products || []);
      setRecentIds(list.recentIds || []);
      setProductInfo({ categoryLabel: list.categoryLabel || "Pastry", message: list.message || "" });
      setLoadError("");
    } catch (error) {
      setLoadError(error.message);
    } finally {
      setLoading(false);
    }
  }, [dayKey]);

  useEffect(() => {
    load();
  }, [load]);

  const locationName = data?.location?.name || "Warehouse";
  const isToday = dayKey === getTodayDateKey();

  const run = async (work) => {
    if (saving) return;
    setSaving(true);
    try {
      await work();
      await load();
    } catch (error) {
      notify("error", error.message);
    } finally {
      setSaving(false);
    }
  };

  const saveBaking = (event) => {
    event.preventDefault();
    run(async () => {
      const filled = bakingLines.filter((line) => line.product || line.qty);
      const noCost = filled.filter((line) => line.product && !line.product.costPrice);
      if (noCost.length) {
        const ok = await confirm({
          title: "No cost price",
          message: `${noCost.map((line) => line.product.name).join(", ")} ${noCost.length === 1 ? "has" : "have"} no cost price, so the batch value counts ${noCost.length === 1 ? "it" : "them"} as ₦0. Save anyway?`,
          confirmLabel: "Save anyway",
          tone: "warning",
        });
        if (!ok) return;
      }

      const result = await callApi("/api/bakery/production", {
        method: "POST",
        body: JSON.stringify({
          dayKey,
          items: filled.map((line) => ({ productId: line.product?._id || "", qty: Number(line.qty) })),
          notes: bakingNotes,
          clientRequestId: requestIdFor("baking"),
        }),
      });
      clearRequestId("baking");
      setBakingLines([emptyLine()]);
      setBakingNotes("");

      const added = result.addedToTill || {};
      const extras = [
        added.products?.length ? `${added.products.join(", ")} added to the ${locationName} till.` : "",
        added.categories?.length ? `Category ${added.categories.join(", ")} added to the ${locationName} till (shows after staff sign in again).` : "",
      ].filter(Boolean);
      notify(
        "success",
        [`Stock is updated and ready to sell on the ${locationName} till.`, ...extras].join(" "),
        `Baking batch ${result.production?.batchNumber || ""} saved`
      );
    });
  };

  const reportLoss = (event) => {
    event.preventDefault();
    run(async () => {
      const items = lossLines
        .filter((line) => line.product || line.qty)
        .map((line) => ({ productId: line.product?._id || "", qty: Number(line.qty), reason: line.reason, notes: line.notes }));
      const result = await callApi("/api/bakery/losses", {
        method: "POST",
        body: JSON.stringify({ dayKey, items, clientRequestId: requestIdFor("loss") }),
      });
      clearRequestId("loss");
      setLossLines([emptyLossLine()]);
      notify("success", result.message || "Sent to an admin for approval.");
    });
  };

  const reviewLoss = (loss, action) =>
    run(async () => {
      const note = await prompt({
        title: action === "approve" ? `Approve loss of ${qty(loss.qty)} ${loss.name}?` : `Reject loss of ${qty(loss.qty)} ${loss.name}?`,
        message:
          action === "approve"
            ? `${formatCurrency(loss.value)} at cost. Stock goes down by ${qty(loss.qty)} now. Add a note if you like.`
            : "Stock stays as it is. Say why it's rejected.",
        placeholder: action === "approve" ? "Optional note" : "Reason",
        confirmLabel: action === "approve" ? "Approve" : "Reject",
        required: action === "reject",
      });
      if (note === null || note === undefined) return;
      await callApi("/api/bakery/losses", { method: "PUT", body: JSON.stringify({ id: loss._id, action, note }) });
      notify("success", action === "approve" ? "Loss approved. Stock updated." : "Loss rejected. Stock not changed.");
    });

  const totals = data?.totals || {};
  const pendingCount = totals.lossesPending || 0;
  const bakingTotal = useMemo(
    () => bakingLines.reduce((sum, line) => sum + Number(line.qty || 0) * Number(line.product?.costPrice || 0), 0),
    [bakingLines]
  );
  const nextBatchOfDay = (data?.production?.length || 0) + 1;
  const lineEditorProps = {
    products,
    recentIds,
    locationName,
    categoryLabel: productInfo.categoryLabel,
    emptyMessage: productInfo.message,
  };

  return (
    <Layout>
      <div className="page-container">
        <div className="page-content">
          <div className="page-header">
            <h1 className="page-title">Bakery</h1>
            <p className="page-subtitle">
              Save each baking batch: the bread goes straight into stock for the {locationName} till. Report losses for an admin to approve.
            </p>
          </div>

          <div className="content-card mb-6 flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
            <div className="flex-1 text-sm font-medium text-gray-700">
              Location
              <p className="mt-1 flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 font-semibold text-gray-900">
                <MapPin className="h-4 w-4 text-amber-600" /> {locationName}
              </p>
            </div>
            <label className="text-sm font-medium text-gray-700">
              Day
              <input
                type="date"
                value={dayKey}
                max={getTodayDateKey()}
                onChange={(event) => event.target.value && setDayKey(event.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            <button type="button" onClick={load} className="btn-action-secondary inline-flex items-center justify-center gap-2" disabled={loading}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </div>

          {loading && !data ? (
            <Loader />
          ) : loadError && !data ? (
            <div className="content-card p-6 text-gray-700">{loadError}</div>
          ) : (
            <>
              <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
                <SummaryCard
                  label="Baking batches"
                  value={formatNumber(totals.bakingBatches || 0)}
                  hint={`${qty(totals.bakedQty)} baked`}
                  accent="border-amber-500"
                />
                <SummaryCard label="Baked value" value={formatCurrency(totals.bakedValue || 0)} hint="At cost price" accent="border-orange-500" />
                <SummaryCard
                  label={`Sold on ${locationName} till`}
                  value={qty(totals.soldHereQty)}
                  hint={totals.soldElsewhereQty ? `+${qty(totals.soldElsewhereQty)} on other tills` : "Units of today's bread"}
                  accent="border-emerald-500"
                />
                <SummaryCard
                  label="Losses"
                  value={formatCurrency(totals.lossValueApproved || 0)}
                  hint={pendingCount ? `${pendingCount} waiting for admin` : "Approved for this day"}
                  accent="border-red-500"
                />
              </div>

              <div className="mb-4 flex gap-2 overflow-x-auto">
                {TABS.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => setTab(entry.key)}
                    className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition ${
                      tab === entry.key ? "bg-amber-600 text-white" : "bg-white text-gray-700 hover:bg-amber-50"
                    }`}
                  >
                    {entry.label}
                    {entry.key === "losses" && pendingCount > 0 && (
                      <span className="ml-2 rounded-full bg-red-500 px-2 py-0.5 text-xs text-white">{pendingCount}</span>
                    )}
                  </button>
                ))}
              </div>

              {tab === "sheet" && (
                <div className="content-card overflow-x-auto p-0">
                  <div className="flex items-center gap-2 border-b border-gray-100 p-4">
                    <ClipboardList className="h-5 w-5 text-amber-600" />
                    <h2 className="text-lg font-semibold text-gray-900">{locationName} · {dayKey}</h2>
                  </div>
                  {data?.sheet?.length ? (
                    <table className="min-w-full text-sm">
                      <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                        <tr>
                          <th className="px-4 py-3">Product</th>
                          <th className="px-3 py-3 text-right">Baked</th>
                          <th className="px-3 py-3 text-right">Sold on {locationName} till</th>
                          <th className="px-3 py-3 text-right">Losses</th>
                          <th className="px-4 py-3 text-right">In stock now</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {data.sheet.map((row) => (
                          <tr key={row.productId}>
                            <td className="min-w-[150px] px-4 py-3">
                              <p className="font-semibold text-gray-900">{row.name}</p>
                              <p className="text-xs text-gray-500">Cost {formatCurrency(row.unitCost)}</p>
                            </td>
                            <td className="px-3 py-3 text-right">
                              {qty(row.baked)}
                              {row.bakingBatches > 0 && (
                                <span className="block whitespace-nowrap text-xs text-gray-500">
                                  {row.bakingBatches} batch{row.bakingBatches === 1 ? "" : "es"}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right font-semibold text-emerald-700">
                              {qty(row.soldHere)}
                              {row.soldElsewhere > 0 && (
                                <span className="block text-xs font-normal text-gray-500">+{qty(row.soldElsewhere)} other tills</span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right text-red-600">
                              {qty(row.lossesApproved)}
                              {row.lossesPending > 0 && <span className="block text-xs text-amber-700">+{qty(row.lossesPending)} waiting</span>}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold">{qty(row.inStock)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="p-6 text-sm text-gray-500">Nothing recorded for this day yet. Start with the Baking batch tab.</p>
                  )}
                  <p className="border-t border-gray-100 p-4 text-xs text-gray-500">
                    Baked bread goes straight into stock and is sold as units on the till. Every till sells from the same stock, so
                    sales on other tills are shown too. Losses only come off stock once an admin approves them.
                  </p>
                </div>
              )}

              {tab === "baking" && (
                <div className="grid gap-6 lg:grid-cols-2">
                  <form onSubmit={saveBaking} className="content-card space-y-4 p-5">
                    <div>
                      <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900">
                        <Flame className="h-5 w-5 text-amber-600" /> Baking batch {nextBatchOfDay}
                      </h2>
                      <p className="mt-1 text-sm text-gray-500">
                        What came out of the oven ({productInfo.categoryLabel} products). On save it goes into stock for the {locationName} till and into this day&apos;s record.
                      </p>
                      {productInfo.message && <p className="mt-1 text-xs font-medium text-amber-700">{productInfo.message}</p>}
                      {!isToday && (
                        <p className="mt-1 text-xs font-medium text-amber-700">
                          You&apos;re saving this for {dayKey}. The stock is added now.
                        </p>
                      )}
                    </div>
                    <QuickAdd products={products} recentIds={recentIds} lines={bakingLines} setLines={setBakingLines} />
                    <LineEditor lines={bakingLines} setLines={setBakingLines} showValue {...lineEditorProps} />
                    <div className="flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-sm">
                      <span className="text-amber-800">Batch value at cost</span>
                      <span className="font-bold text-amber-900">{formatCurrency(bakingTotal)}</span>
                    </div>
                    <input
                      value={bakingNotes}
                      onChange={(event) => setBakingNotes(event.target.value)}
                      placeholder="Notes (optional)"
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                    />
                    <button type="submit" disabled={saving} className="btn-action-primary w-full">
                      {saving ? "Saving…" : "Save baking batch"}
                    </button>
                  </form>

                  <div className="content-card p-5">
                    <h3 className="mb-3 font-semibold text-gray-900">Baking batches on {dayKey}</h3>
                    {(data?.production || []).length === 0 ? (
                      <p className="text-sm text-gray-500">No baking batches saved yet.</p>
                    ) : (
                      <ul className="divide-y divide-gray-100">
                        {data.production.map((entry) => (
                          <li key={entry._id} className="py-3 text-sm">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <p className="font-semibold text-gray-900">{entry.batchNumber || "Baking batch"}</p>
                              <p className="font-semibold text-gray-700">{formatCurrency(entry.totalCost || 0)}</p>
                            </div>
                            <p className="text-xs text-gray-500">{time(entry.createdAt)} · {entry.recordedBy?.name}</p>
                            <p className="mt-1 text-gray-800">{entry.items.map((item) => `${qty(item.qty)} × ${item.name}`).join(", ")}</p>
                            {entry.notes && <p className="text-xs text-gray-500">{entry.notes}</p>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {tab === "losses" && (
                <div className="grid gap-6 lg:grid-cols-2">
                  <form onSubmit={reportLoss} className="content-card space-y-4 p-5">
                    <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900">
                      <PackageMinus className="h-5 w-5 text-red-600" /> Report a loss
                    </h2>
                    <p className="text-sm text-gray-500">Damaged, stale or burnt bread. An admin has to approve it before stock goes down.</p>
                    <LineEditor
                      lines={lossLines}
                      setLines={(updater) =>
                        setLossLines((current) => {
                          const next = typeof updater === "function" ? updater(current) : updater;
                          return next.map((line) => ({ reason: "Damaged", notes: "", ...line }));
                        })
                      }
                      showValue
                      {...lineEditorProps}
                      extra={(line, update) => (
                        <div className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)]">
                          <select value={line.reason} onChange={(event) => update({ reason: event.target.value })} className="rounded-lg border border-gray-300 px-3 py-2 text-sm">
                            {LOSS_REASONS.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                          </select>
                          <input value={line.notes} onChange={(event) => update({ notes: event.target.value })} placeholder="What happened? (optional)" className="rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                        </div>
                      )}
                    />
                    <button type="submit" disabled={saving} className="btn-action-danger w-full">Send for approval</button>
                  </form>

                  <div className="space-y-6">
                    <div className="content-card p-5">
                      <h3 className="mb-1 font-semibold text-gray-900">Waiting for approval</h3>
                      <p className="mb-3 text-xs text-gray-500">
                        {data?.canApprove ? "All days. Approving takes the bread off stock." : "An admin approves these. Stock changes only after approval."}
                      </p>
                      {(data?.pendingLosses || []).length === 0 ? (
                        <p className="text-sm text-gray-500">Nothing waiting.</p>
                      ) : (
                        <ul className="divide-y divide-gray-100">
                          {data.pendingLosses.map((loss) => (
                            <li key={loss._id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                              <div className="min-w-0">
                                <p className="font-semibold text-gray-900">{qty(loss.qty)} × {loss.name} <span className="font-normal text-gray-500">({formatCurrency(loss.value)})</span></p>
                                <p className="text-xs text-gray-500">
                                  {loss.reason}{loss.notes ? ` · ${loss.notes}` : ""} · {loss.dayKey} · by {loss.recordedBy?.name}
                                </p>
                              </div>
                              {data.canApprove && (
                                <div className="flex gap-2">
                                  <button type="button" disabled={saving} onClick={() => reviewLoss(loss, "reject")} className="btn-action-secondary inline-flex items-center gap-1">
                                    <XCircle className="h-4 w-4" /> Reject
                                  </button>
                                  <button type="button" disabled={saving} onClick={() => reviewLoss(loss, "approve")} className="btn-action-success inline-flex items-center gap-1">
                                    <CheckCircle2 className="h-4 w-4" /> Approve
                                  </button>
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="content-card p-5">
                      <h3 className="mb-3 font-semibold text-gray-900">Losses on {dayKey}</h3>
                      {(data?.losses || []).length === 0 ? (
                        <p className="text-sm text-gray-500">No losses reported.</p>
                      ) : (
                        <ul className="divide-y divide-gray-100">
                          {data.losses.map((loss) => (
                            <li key={loss._id} className="flex items-center justify-between gap-3 py-3 text-sm">
                              <div className="min-w-0">
                                <p className="text-gray-900">{qty(loss.qty)} × {loss.name} · {formatCurrency(loss.value)}</p>
                                <p className="text-xs text-gray-500">
                                  {loss.reason} · by {loss.recordedBy?.name}
                                  {loss.reviewedBy?.name ? ` · ${loss.status} by ${loss.reviewedBy.name}` : ""}
                                  {loss.reviewNote ? ` · ${loss.reviewNote}` : ""}
                                </p>
                              </div>
                              <StatusBadge status={loss.status} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Layout>
  );
}
