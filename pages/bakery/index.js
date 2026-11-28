import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Layout from "@/components/Layout";
import Loader from "@/components/Loader";
import { useDialog } from "@/components/DialogProvider";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getTodayDateKey } from "@/lib/dateFilter";
import { getActiveLocations } from "@/lib/locationsCache";
import { CheckCircle2, ClipboardList, Flame, PackageMinus, Plus, RefreshCw, Send, Trash2, Undo2, X, XCircle } from "lucide-react";

const LOSS_REASONS = ["Damaged", "Stale / expired", "Burnt", "Other"];
const LOCATION_KEY = "bakery_location_id";
const TABS = [
  { key: "sheet", label: "Day sheet" },
  { key: "baking", label: "Baking" },
  { key: "batches", label: "Batches" },
  { key: "losses", label: "Losses" },
];

const newRequestId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `bakery-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const qty = (value) => formatNumber(value || 0, { maximumFractionDigits: 2 });
const time = (value) =>
  value ? new Date(value).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }) : "";
const emptyLine = () => ({ key: newRequestId(), product: null, qty: "" });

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

/** Search box that picks one product (with cost price and stock). */
function ProductPicker({ locationId, value, onChange, recent }) {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open || search.trim().length < 2) {
      setResults([]);
      return undefined;
    }
    const timer = setTimeout(async () => {
      try {
        const data = await callApi(`/api/bakery/products?locationId=${locationId}&search=${encodeURIComponent(search.trim())}`);
        setResults(data.products || []);
      } catch {
        setResults([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [search, locationId, open]);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-gray-900">{value.name}</p>
          <p className="text-xs text-gray-500">
            Cost {formatCurrency(value.costPrice || 0)} · In stock {qty(value.quantity)}
          </p>
        </div>
        <button type="button" onClick={() => onChange(null)} className="text-gray-400 hover:text-gray-700" aria-label="Change product">
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  const options = search.trim().length >= 2 ? results : recent;
  return (
    <div className="relative">
      <input
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Search product…"
        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
      />
      {open && options.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-gray-200 bg-white shadow-lg">
          {search.trim().length < 2 && <li className="px-3 pt-2 text-xs font-semibold uppercase text-gray-400">Used recently</li>}
          {options.map((product) => (
            <li key={product._id}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(product);
                  setSearch("");
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-amber-50"
              >
                <span className="truncate font-medium text-gray-900">{product.name}</span>
                <span className="shrink-0 text-xs text-gray-500">
                  {formatCurrency(product.costPrice || 0)} · {qty(product.quantity)} in stock
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Rows of product + quantity, with optional extra columns. */
function LineEditor({ lines, setLines, locationId, recent, showValue = false, extra }) {
  const update = (key, patch) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  return (
    <div className="space-y-3">
      {lines.map((line) => {
        const lineValue = Number(line.qty || 0) * Number(line.product?.costPrice || 0);
        return (
          <div key={line.key} className="grid grid-cols-1 gap-2 rounded-xl border border-gray-100 bg-gray-50 p-3 md:grid-cols-[minmax(0,2fr)_110px_auto] md:items-start">
            <ProductPicker locationId={locationId} recent={recent} value={line.product} onChange={(product) => update(line.key, { product })} />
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
            <div className="flex items-center justify-between gap-3 md:justify-end">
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
  out: "bg-amber-100 text-amber-800",
  closed: "bg-emerald-100 text-emerald-800",
  cancelled: "bg-gray-100 text-gray-600",
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-700",
};
const STATUS_LABELS = { out: "Out", closed: "Closed", cancelled: "Cancelled", pending: "Waiting for admin", approved: "Approved", rejected: "Rejected" };

function StatusBadge({ status }) {
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[status] || "bg-gray-100 text-gray-600"}`}>
      {STATUS_LABELS[status] || status}
    </span>
  );
}

export default function BakeryPage() {
  const { confirm, prompt, toast } = useDialog();
  const [locations, setLocations] = useState([]);
  const [locationId, setLocationId] = useState("");
  const [dayKey, setDayKey] = useState(getTodayDateKey());
  const [tab, setTab] = useState("sheet");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [recent, setRecent] = useState([]);

  const [bakingLines, setBakingLines] = useState([emptyLine()]);
  const [bakingNotes, setBakingNotes] = useState("");
  const [batchForm, setBatchForm] = useState({ customerName: "", customerPhone: "", notes: "" });
  const [batchLines, setBatchLines] = useState([emptyLine()]);
  const [lossLines, setLossLines] = useState([{ ...emptyLine(), reason: "Damaged", notes: "" }]);
  const [returnsDraft, setReturnsDraft] = useState({}); // batchId -> { productId: qty }
  const requestIds = useRef({});

  const notify = useCallback(
    (tone, message) => toast({ title: tone === "error" ? "Couldn't save" : "Saved", message, tone }),
    [toast]
  );

  // One request id per form submission; reset when the form is cleared.
  const requestIdFor = (form) => {
    if (!requestIds.current[form]) requestIds.current[form] = newRequestId();
    return requestIds.current[form];
  };
  const clearRequestId = (form) => {
    delete requestIds.current[form];
  };

  useEffect(() => {
    getActiveLocations()
      .then((list) => {
        const active = Array.isArray(list) ? list : [];
        setLocations(active);
        let saved = "";
        try {
          saved = localStorage.getItem(LOCATION_KEY) || "";
        } catch {}
        const preferred =
          active.find((loc) => String(loc._id) === saved) ||
          active.find((loc) => /warehouse|bakery/i.test(loc.name || "")) ||
          active[0];
        if (preferred) setLocationId(String(preferred._id));
        else setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const load = useCallback(async () => {
    if (!locationId) return;
    setLoading(true);
    try {
      const [day, products] = await Promise.all([
        callApi(`/api/bakery?date=${dayKey}&locationId=${locationId}`),
        callApi(`/api/bakery/products?locationId=${locationId}`),
      ]);
      setData(day);
      setRecent(products.recent || []);
    } catch (error) {
      notify("error", error.message);
    } finally {
      setLoading(false);
    }
  }, [dayKey, locationId, notify]);

  useEffect(() => {
    load();
  }, [load]);

  const changeLocation = (value) => {
    setLocationId(value);
    try {
      localStorage.setItem(LOCATION_KEY, value);
    } catch {}
  };

  const linesPayload = (lines) =>
    lines.filter((line) => line.product || line.qty).map((line) => ({ productId: line.product?._id || "", qty: Number(line.qty) }));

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
      await callApi("/api/bakery/production", {
        method: "POST",
        body: JSON.stringify({
          dayKey,
          locationId,
          items: linesPayload(bakingLines),
          notes: bakingNotes,
          clientRequestId: requestIdFor("baking"),
        }),
      });
      clearRequestId("baking");
      setBakingLines([emptyLine()]);
      setBakingNotes("");
      notify("success", "Baking saved and added to stock.");
    });
  };

  const sendBatch = (event) => {
    event.preventDefault();
    run(async () => {
      const short = batchLines.filter((line) => line.product && Number(line.qty) > Number(line.product.quantity || 0));
      if (short.length) {
        const ok = await confirm({
          title: "More than is in stock",
          message: `${short.map((line) => `${line.product.name}: sending ${qty(line.qty)}, stock shows ${qty(line.product.quantity)}`).join(". ")}. Record today's baking first if it isn't in yet. Send anyway?`,
          confirmLabel: "Send anyway",
          tone: "warning",
        });
        if (!ok) return;
      }
      await callApi("/api/bakery/batches", {
        method: "POST",
        body: JSON.stringify({
          dayKey,
          locationId,
          ...batchForm,
          items: linesPayload(batchLines),
          clientRequestId: requestIdFor("batch"),
        }),
      });
      clearRequestId("batch");
      setBatchLines([emptyLine()]);
      setBatchForm({ customerName: "", customerPhone: "", notes: "" });
      notify("success", "Batch sent out. The bread has left stock.");
    });
  };

  const closeBatch = (batch) =>
    run(async () => {
      const draft = returnsDraft[batch._id] || {};
      const returns = batch.items.map((item) => ({ productId: item.productId, qtyReturned: Number(draft[item.productId] || 0) }));
      const valueBack = batch.items.reduce((sum, item) => sum + Number(draft[item.productId] || 0) * Number(item.unitCost || 0), 0);
      const ok = await confirm({
        title: `Close ${batch.batchNumber}?`,
        message: `Returned: ${formatCurrency(valueBack)} goes back into stock. Sold: ${formatCurrency(batch.valueOut - valueBack)} is saved as a batch sale. This can't be undone here.`,
        confirmLabel: "Close batch",
      });
      if (!ok) return;
      await callApi("/api/bakery/batches", { method: "PUT", body: JSON.stringify({ id: batch._id, action: "close", returns }) });
      setReturnsDraft((current) => {
        const next = { ...current };
        delete next[batch._id];
        return next;
      });
      notify("success", "Batch closed. Returned bread is back in stock.");
    });

  const cancelBatch = (batch) =>
    run(async () => {
      const reason = await prompt({
        title: `Cancel ${batch.batchNumber}?`,
        message: "All of this batch goes back into stock and nothing is sold. Why is it being cancelled?",
        placeholder: "e.g. Sent by mistake",
        confirmLabel: "Cancel batch",
        required: true,
      });
      if (reason === null || reason === undefined) return;
      await callApi("/api/bakery/batches", { method: "PUT", body: JSON.stringify({ id: batch._id, action: "cancel", reason }) });
      notify("success", "Batch cancelled. All of it is back in stock.");
    });

  const reportLoss = (event) => {
    event.preventDefault();
    run(async () => {
      const items = lossLines
        .filter((line) => line.product || line.qty)
        .map((line) => ({ productId: line.product?._id || "", qty: Number(line.qty), reason: line.reason, notes: line.notes }));
      const result = await callApi("/api/bakery/losses", {
        method: "POST",
        body: JSON.stringify({ dayKey, locationId, items, clientRequestId: requestIdFor("loss") }),
      });
      clearRequestId("loss");
      setLossLines([{ ...emptyLine(), reason: "Damaged", notes: "" }]);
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
  const batchLineTotal = useMemo(
    () => batchLines.reduce((sum, line) => sum + Number(line.qty || 0) * Number(line.product?.costPrice || 0), 0),
    [batchLines]
  );
  const sellerNames = useMemo(
    () => [...new Set((data?.batches || []).map((batch) => batch.customerName).filter(Boolean))],
    [data?.batches]
  );
  const locationName = locations.find((loc) => String(loc._id) === locationId)?.name || "";
  const pendingCount = totals.lossesPending || 0;

  return (
    <Layout>
      <div className="page-container">
        <div className="page-content">
          <div className="page-header">
            <h1 className="page-title">Bakery</h1>
            <p className="page-subtitle">
              Record baking, send bread out in batches at cost price, take back what wasn&apos;t sold, and report losses for an admin to approve.
            </p>
          </div>

          <div className="content-card mb-6 flex flex-col gap-3 p-4 md:flex-row md:items-end">
            <label className="flex-1 text-sm font-medium text-gray-700">
              Location
              <select value={locationId} onChange={(event) => changeLocation(event.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2">
                {locations.map((loc) => (
                  <option key={loc._id} value={loc._id}>{loc.name}</option>
                ))}
              </select>
            </label>
            <label className="text-sm font-medium text-gray-700">
              Day
              <input type="date" value={dayKey} max={getTodayDateKey()} onChange={(event) => event.target.value && setDayKey(event.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2" />
            </label>
            <button type="button" onClick={load} className="btn-action-secondary inline-flex items-center justify-center gap-2" disabled={loading}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </div>

          {!locationId && !loading ? (
            <div className="content-card p-6 text-gray-600">Add a location in Setup first.</div>
          ) : loading && !data ? (
            <Loader />
          ) : (
            <>
              <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
                <SummaryCard label="Baked" value={qty(totals.bakedQty)} hint={`${formatCurrency(totals.bakedValue)} at cost`} accent="border-amber-500" />
                <SummaryCard label="Sent out" value={formatCurrency(totals.valueOut)} hint={totals.batchesOut ? `${totals.batchesOut} batch(es) still out` : "All batches back"} accent="border-blue-500" />
                <SummaryCard label="Returned" value={formatCurrency(totals.valueReturned)} hint="Back in stock for unit sales" accent="border-sky-500" />
                <SummaryCard label="Sold in batches" value={formatCurrency(totals.valueSold)} hint="Sent out − returned" accent="border-emerald-500" />
                <SummaryCard
                  label="Losses"
                  value={formatCurrency(totals.lossValueApproved)}
                  hint={pendingCount ? `${pendingCount} waiting for admin` : "Approved today"}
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
                    {entry.key === "batches" && totals.batchesOut > 0 && (
                      <span className="ml-2 rounded-full bg-amber-200 px-2 py-0.5 text-xs text-amber-900">{totals.batchesOut} out</span>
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
                          <th className="px-3 py-3 text-right">Sent out</th>
                          <th className="px-3 py-3 text-right">Kept back</th>
                          <th className="px-3 py-3 text-right">Returned</th>
                          <th className="px-3 py-3 text-right">Sold in batches</th>
                          <th className="px-3 py-3 text-right">Still out</th>
                          <th className="px-3 py-3 text-right">Sold as units (till)</th>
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
                            <td className="px-3 py-3 text-right">{qty(row.baked)}</td>
                            <td className="px-3 py-3 text-right">{qty(row.sentOut)}</td>
                            <td className="px-3 py-3 text-right">{qty(row.keptBack)}</td>
                            <td className="px-3 py-3 text-right">{qty(row.returned)}</td>
                            <td className="px-3 py-3 text-right font-semibold text-emerald-700">{qty(row.soldInBatches)}</td>
                            <td className="px-3 py-3 text-right text-amber-700">{qty(row.stillOut)}</td>
                            <td className="px-3 py-3 text-right">{qty(row.soldAsUnits)}</td>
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
                    <p className="p-6 text-sm text-gray-500">Nothing recorded for this day yet. Start with the Baking tab.</p>
                  )}
                  <p className="border-t border-gray-100 p-4 text-xs text-gray-500">
                    Kept back = baked − sent out (sold as units on the till). Returned bread goes back into stock. &quot;Sold as units&quot; counts this location&apos;s till sales of the product today.
                  </p>
                </div>
              )}

              {tab === "baking" && (
                <div className="grid gap-6 lg:grid-cols-2">
                  <form onSubmit={saveBaking} className="content-card space-y-4 p-5">
                    <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900">
                      <Flame className="h-5 w-5 text-amber-600" /> Record baking
                    </h2>
                    <p className="text-sm text-gray-500">What came out of the oven. It&apos;s added to stock straight away.</p>
                    <LineEditor lines={bakingLines} setLines={setBakingLines} locationId={locationId} recent={recent} />
                    <input value={bakingNotes} onChange={(event) => setBakingNotes(event.target.value)} placeholder="Notes (optional)" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                    <button type="submit" disabled={saving} className="btn-action-primary w-full">Save baking</button>
                  </form>
                  <div className="content-card p-5">
                    <h3 className="mb-3 font-semibold text-gray-900">Baked on {dayKey}</h3>
                    {(data?.production || []).length === 0 ? (
                      <p className="text-sm text-gray-500">No baking recorded yet.</p>
                    ) : (
                      <ul className="divide-y divide-gray-100">
                        {data.production.map((entry) => (
                          <li key={entry._id} className="py-3 text-sm">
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

              {tab === "batches" && (
                <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
                  <form onSubmit={sendBatch} className="content-card space-y-4 p-5">
                    <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900">
                      <Send className="h-5 w-5 text-blue-600" /> Send out a batch
                    </h2>
                    <p className="text-sm text-gray-500">Priced at cost. The bread leaves stock now; record what comes back when the seller returns.</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <input
                        required
                        list="bakery-sellers"
                        value={batchForm.customerName}
                        onChange={(event) => setBatchForm((current) => ({ ...current, customerName: event.target.value }))}
                        placeholder="Seller / customer name"
                        className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                      />
                      <datalist id="bakery-sellers">
                        {sellerNames.map((name) => <option key={name} value={name} />)}
                      </datalist>
                      <input
                        value={batchForm.customerPhone}
                        onChange={(event) => setBatchForm((current) => ({ ...current, customerPhone: event.target.value }))}
                        placeholder="Phone (optional)"
                        className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <LineEditor lines={batchLines} setLines={setBatchLines} locationId={locationId} recent={recent} showValue />
                    <div className="flex items-center justify-between rounded-lg bg-blue-50 px-3 py-2 text-sm">
                      <span className="text-blue-800">Batch value at cost</span>
                      <span className="font-bold text-blue-900">{formatCurrency(batchLineTotal)}</span>
                    </div>
                    <input
                      value={batchForm.notes}
                      onChange={(event) => setBatchForm((current) => ({ ...current, notes: event.target.value }))}
                      placeholder="Notes (optional)"
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                    />
                    <button type="submit" disabled={saving} className="btn-action-primary w-full">Send out batch</button>
                  </form>

                  <div className="space-y-4">
                    {(data?.batches || []).length === 0 && <div className="content-card p-5 text-sm text-gray-500">No batches on {dayKey}.</div>}
                    {(data?.batches || []).map((batch) => {
                      const draft = returnsDraft[batch._id];
                      const editing = Boolean(draft);
                      const draftBack = editing
                        ? batch.items.reduce((sum, item) => sum + Number(draft[item.productId] || 0) * Number(item.unitCost || 0), 0)
                        : 0;
                      return (
                        <div key={batch._id} className="content-card p-5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-gray-900">{batch.customerName}</p>
                              <p className="text-xs text-gray-500">
                                {batch.batchNumber} · sent {time(batch.sentAt)} by {batch.sentBy?.name}
                                {batch.customerPhone ? ` · ${batch.customerPhone}` : ""}
                              </p>
                            </div>
                            <StatusBadge status={batch.status} />
                          </div>
                          <table className="mt-3 w-full text-sm">
                            <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                              <tr>
                                <th className="px-2 py-2">Product</th>
                                <th className="px-2 py-2 text-right">Out</th>
                                <th className="px-2 py-2 text-right">Returned</th>
                                <th className="px-2 py-2 text-right">Sold</th>
                                <th className="px-2 py-2 text-right">Value sold</th>
                              </tr>
                            </thead>
                            <tbody>
                              {batch.items.map((item) => {
                                const back = editing ? Number(draft[item.productId] || 0) : Number(item.qtyReturned || 0);
                                const sold = batch.status === "cancelled" ? 0 : Number(item.qtyOut) - back;
                                return (
                                  <tr key={item.productId} className="border-t border-gray-100">
                                    <td className="px-2 py-2">
                                      {item.name}
                                      <span className="block text-xs text-gray-500">{formatCurrency(item.unitCost)} each</span>
                                    </td>
                                    <td className="px-2 py-2 text-right">{qty(item.qtyOut)}</td>
                                    <td className="px-2 py-2 text-right">
                                      {editing ? (
                                        <input
                                          type="number"
                                          min="0"
                                          max={item.qtyOut}
                                          step="any"
                                          inputMode="decimal"
                                          value={draft[item.productId] ?? ""}
                                          onChange={(event) =>
                                            setReturnsDraft((current) => ({
                                              ...current,
                                              [batch._id]: { ...current[batch._id], [item.productId]: event.target.value },
                                            }))
                                          }
                                          className="w-20 rounded-lg border border-gray-300 px-2 py-1 text-right"
                                        />
                                      ) : batch.status === "out" ? "—" : qty(item.qtyReturned)}
                                    </td>
                                    <td className="px-2 py-2 text-right">{batch.status === "out" && !editing ? "—" : qty(sold)}</td>
                                    <td className="px-2 py-2 text-right font-semibold">
                                      {batch.status === "out" && !editing ? "—" : formatCurrency(sold * Number(item.unitCost || 0))}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3 text-sm">
                            <span className="text-gray-600">
                              Out {formatCurrency(batch.valueOut)}
                              {batch.status === "closed" && <> · Returned {formatCurrency(batch.valueReturned)} · <strong className="text-emerald-700">Sold {formatCurrency(batch.valueSold)}</strong></>}
                              {editing && <> · Returned {formatCurrency(draftBack)} · <strong className="text-emerald-700">Sold {formatCurrency(batch.valueOut - draftBack)}</strong></>}
                              {batch.status === "cancelled" && batch.cancelReason && <> · {batch.cancelReason}</>}
                            </span>
                            {batch.status === "out" && (
                              <div className="flex gap-2">
                                {editing ? (
                                  <>
                                    <button type="button" className="btn-action-secondary" onClick={() => setReturnsDraft((current) => { const next = { ...current }; delete next[batch._id]; return next; })}>
                                      Back
                                    </button>
                                    <button type="button" disabled={saving} className="btn-action-success" onClick={() => closeBatch(batch)}>
                                      Close batch
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button type="button" disabled={saving} className="btn-action-secondary inline-flex items-center gap-1" onClick={() => cancelBatch(batch)}>
                                      <XCircle className="h-4 w-4" /> Cancel
                                    </button>
                                    <button
                                      type="button"
                                      className="btn-action-primary inline-flex items-center gap-1"
                                      onClick={() => setReturnsDraft((current) => ({ ...current, [batch._id]: Object.fromEntries(batch.items.map((item) => [item.productId, ""])) }))}
                                    >
                                      <Undo2 className="h-4 w-4" /> Record return
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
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
                      locationId={locationId}
                      recent={recent}
                      showValue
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
                        {data?.canApprove ? "All locations and days. Approving takes the bread off stock." : "An admin approves these. Stock changes only after approval."}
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
                                  {loss.reason}{loss.notes ? ` · ${loss.notes}` : ""} · {loss.locationName} · {loss.dayKey} · by {loss.recordedBy?.name}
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
