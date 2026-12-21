import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import Layout from "@/components/Layout";
import Loader from "@/components/Loader";
import BakeryReport from "@/components/bakery/BakeryReport";
import { useDialog } from "@/components/DialogProvider";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getTodayDateKey } from "@/lib/dateFilter";
import {
  Ban,
  CheckCircle2,
  ClipboardList,
  Clock,
  Flame,
  History,
  MapPin,
  PackageMinus,
  Pencil,
  Plus,
  RefreshCw,
  StickyNote,
  Trash2,
  X,
  XCircle,
} from "lucide-react";

const LOSS_REASONS = ["Damaged", "Stale / expired", "Burnt", "Other"];
const TABS = [
  { key: "sheet", label: "Day record" },
  { key: "baking", label: "Baking batch" },
  { key: "batches", label: "Batches out" },
  { key: "losses", label: "Losses" },
  { key: "report", label: "Report" },
];
const RECIPIENT_LABELS = { staff: "Sales person", wholesale: "Wholesale customer", driver: "Driver" };
const MAX_OPTIONS = 60;

const newRequestId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `bakery-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const qty = (value) => formatNumber(value || 0, { maximumFractionDigits: 2 });
const time = (value) =>
  value ? new Date(value).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }) : "";
const emptyLine = (product = null) => ({ key: newRequestId(), product, qty: "" });
const emptyLossLine = () => ({ ...emptyLine(), reason: "Damaged", notes: "", productionId: "" });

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

/** Lines → [{ productId, name, qty }], adding up lines for the same product. */
function linesToItems(lines) {
  const merged = new Map();
  lines.forEach((line) => {
    const amount = Number(line.qty || 0);
    if (!line.product || !(amount > 0)) return;
    const current = merged.get(line.product._id) || { productId: line.product._id, name: line.product.name, qty: 0 };
    current.qty += amount;
    merged.set(line.product._id, current);
  });
  return [...merged.values()];
}

/** Products whose quantity differs between two versions of a batch. */
function describeChanges(before = [], after = []) {
  const rows = new Map();
  before.forEach((item) => rows.set(String(item.productId), { name: item.name, before: Number(item.qty || 0), after: 0 }));
  after.forEach((item) => {
    const key = String(item.productId);
    const row = rows.get(key) || { name: item.name, before: 0, after: 0 };
    row.after = Number(item.qty || 0);
    rows.set(key, row);
  });
  return [...rows.values()].filter((row) => Math.abs(row.after - row.before) > 0.00001);
}

const signed = (value) => `${value > 0 ? "+" : "−"}${qty(Math.abs(value))}`;
const stamp = (value) =>
  value
    ? new Date(value).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })
    : "";

function EditHistory({ edits }) {
  if (!edits?.length) return null;
  return (
    <ul className="mt-3 space-y-2 border-t border-dashed border-gray-200 pt-3">
      {[...edits].reverse().map((edit, index) => {
        const changes = edit.action === "void" ? [] : describeChanges(edit.before, edit.after);
        const notesChanged = edit.action === "edit" && (edit.notesBefore || "") !== (edit.notesAfter || "");
        return (
          <li key={`${edit.at}-${index}`} className="flex gap-2 text-xs text-gray-600">
            <History className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" />
            <div className="min-w-0">
              <p>
                <span className="font-semibold text-gray-800">{edit.action === "void" ? "Removed" : "Corrected"}</span> by {edit.by?.name || "admin"} · {stamp(edit.at)}
              </p>
              {changes.length > 0 && (
                <p className="text-gray-500">{changes.map((change) => `${change.name} ${qty(change.before)} → ${qty(change.after)}`).join(" · ")}</p>
              )}
              {notesChanged && <p className="text-gray-500">Notes changed</p>}
              {edit.reason && <p className="italic text-gray-500">“{edit.reason}”</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** One baking batch in the day's list. Shows the editor inside when an admin edits it. */
function BakingBatchCard({ entry, canEdit, editing, onEdit, children }) {
  const removed = entry.status === "voided";
  const corrected = (entry.edits || []).some((edit) => edit.action === "edit");
  const totalQty = (entry.items || []).reduce((sum, item) => sum + Number(item.qty || 0), 0);
  const frame = removed
    ? "border-gray-200 bg-gray-50"
    : editing
      ? "border-amber-300 bg-amber-50/40 ring-2 ring-amber-100"
      : "border-gray-200 bg-white hover:border-amber-200";

  return (
    <li className={`rounded-xl border p-4 transition ${frame}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${removed ? "bg-gray-200 text-gray-500 line-through" : "bg-amber-100 text-amber-800"}`}>
              {entry.batchNumber || "Baking batch"}
            </span>
            {removed && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">Removed</span>}
            {!removed && corrected && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-700">Corrected</span>}
          </div>
          <p className="mt-1.5 flex items-center gap-1 text-xs text-gray-500">
            <Clock className="h-3.5 w-3.5" /> {time(entry.createdAt)} · {entry.recordedBy?.name || "Staff"}
          </p>
        </div>
        <div className="flex shrink-0 items-start gap-2">
          <div className="text-right">
            <p className={`text-sm font-bold ${removed ? "text-gray-400 line-through" : "text-gray-900"}`}>{formatCurrency(entry.totalCost || 0)}</p>
            <p className="text-xs text-gray-500">
              {qty(totalQty)} {totalQty === 1 ? "item" : "items"}
            </p>
          </div>
          {canEdit && !removed && !editing && (
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:border-amber-400 hover:text-amber-700"
            >
              <Pencil className="h-3.5 w-3.5" /> Edit
            </button>
          )}
        </div>
      </div>

      {editing ? (
        children
      ) : (
        <>
          {removed || !entry.lines ? (
            <ul className="mt-3 divide-y divide-gray-100 rounded-lg border border-gray-100">
              {(entry.items || []).map((item) => (
                <li key={String(item.productId)} className={`flex items-center justify-between gap-3 px-3 py-2 text-sm ${removed ? "text-gray-400 line-through" : ""}`}>
                  <span className="min-w-0 text-gray-800">{item.name}</span>
                  <span className="flex shrink-0 items-baseline gap-3">
                    <span className="font-semibold">{qty(item.qty)}</span>
                    <span className="w-24 text-right text-xs text-gray-500">{formatCurrency(Number(item.qty || 0) * Number(item.unitCost || 0))}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            // What happened to the bread so far: sent out at the till, sold, came back, lost, left to send
            <div className="mt-3 overflow-x-auto rounded-lg border border-gray-100">
              <table className="min-w-full text-sm tabular-nums">
                <thead className="whitespace-nowrap bg-gray-50 text-left text-[11px] uppercase text-gray-400">
                  <tr>
                    <th className="px-3 py-1.5 font-semibold">Bread</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Baked</th>
                    <th className="px-2 py-1.5 text-right font-semibold" title="Out with staff or customers now">Out</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Sold</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Back</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Lost</th>
                    <th className="px-3 py-1.5 text-right font-semibold">Left</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {entry.lines.map((line) => (
                    <tr key={line.productId}>
                      <td className="min-w-[8rem] px-3 py-2">
                        <span className="text-gray-800">{line.name}</span>
                        <span className="block text-xs text-gray-400">{formatCurrency(line.baked * line.unitCost)}</span>
                      </td>
                      <td className="px-2 py-2 text-right font-semibold">{qty(line.baked)}</td>
                      <td className="px-2 py-2 text-right text-amber-700">{line.stillOut ? qty(line.stillOut) : "—"}</td>
                      <td className="px-2 py-2 text-right text-emerald-700">{line.sold ? qty(line.sold) : "—"}</td>
                      <td className="px-2 py-2 text-right text-sky-700">{line.returned ? qty(line.returned) : "—"}</td>
                      <td className="px-2 py-2 text-right text-red-600">{line.lost ? qty(line.lost) : "—"}</td>
                      <td className="px-3 py-2 text-right font-semibold">{qty(line.left)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {entry.notes && (
            <p className="mt-2 flex gap-1.5 text-xs text-gray-600">
              <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" /> {entry.notes}
            </p>
          )}
          <EditHistory edits={entry.edits} />
        </>
      )}
    </li>
  );
}

/** Admin's corrections to a baking batch, shown inside its card. */
function BatchEditor({ entry, draft, setDraft, pickerProps, saving, onCancel, onSave, onRemove }) {
  const setLines = (updater) =>
    setDraft((current) => ({ ...current, lines: typeof updater === "function" ? updater(current.lines) : updater }));
  const savedCost = new Map((entry.items || []).map((item) => [String(item.productId), Number(item.unitCost || 0)]));
  const newItems = linesToItems(draft.lines);
  const changes = describeChanges(entry.items, newItems);
  const newTotal = newItems.reduce(
    (sum, item) =>
      sum + item.qty * (savedCost.has(item.productId) ? savedCost.get(item.productId) : Number(draft.lines.find((line) => line.product?._id === item.productId)?.product?.costPrice || 0)),
    0
  );

  return (
    <div className="mt-3 space-y-3">
      <LineEditor lines={draft.lines} setLines={setLines} showValue {...pickerProps} />
      <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm">
        <span className="text-gray-600">Batch value at cost</span>
        <span>
          <span className="mr-2 text-xs text-gray-400 line-through">{formatCurrency(entry.totalCost || 0)}</span>
          <span className="font-bold text-gray-900">{formatCurrency(newTotal)}</span>
        </span>
      </div>
      <input
        value={draft.notes}
        onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))}
        placeholder="Notes (optional)"
        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
      />
      <label className="block text-sm font-medium text-gray-700">
        What was the mistake? <span className="text-red-600">*</span>
        <input
          value={draft.reason}
          onChange={(event) => setDraft((current) => ({ ...current, reason: event.target.value }))}
          placeholder="e.g. Typed 100 instead of 10"
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal"
        />
      </label>
      {changes.length > 0 ? (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          <p className="mb-1 font-semibold">On save, stock changes by:</p>
          <ul className="space-y-0.5">
            {changes.map((change) => (
              <li key={change.name} className="flex justify-between gap-3">
                <span>{change.name} ({qty(change.before)} → {qty(change.after)})</span>
                <span className={`font-semibold ${change.after > change.before ? "text-emerald-700" : "text-red-700"}`}>{signed(change.after - change.before)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-xs text-gray-500">No quantities changed yet. Stock only moves by the difference.</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
        <button
          type="button"
          onClick={onRemove}
          disabled={saving}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-semibold text-red-600 hover:bg-red-50"
        >
          <Ban className="h-4 w-4" /> Remove batch
        </button>
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} disabled={saving} className="btn-action-secondary">
            Cancel
          </button>
          <button type="button" onClick={onSave} disabled={saving} className="btn-action-primary">
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

const BATCH_STATUS = {
  out: { label: "Still out", style: "bg-amber-100 text-amber-800" },
  closed: { label: "Closed", style: "bg-emerald-100 text-emerald-800" },
  cancelled: { label: "Cancelled", style: "bg-gray-200 text-gray-700" },
};

/** A batch sent out at the till (read-only here). */
function BatchOutCard({ batch }) {
  const status = BATCH_STATUS[batch.status] || BATCH_STATUS.out;
  const cancelled = batch.status === "cancelled";
  const open = batch.status === "out";
  return (
    <li className={`rounded-xl border p-4 ${cancelled ? "border-gray-200 bg-gray-50" : "border-gray-200 bg-white"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-gray-900">{batch.customerName}</p>
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">
              {RECIPIENT_LABELS[batch.recipientType] || RECIPIENT_LABELS.driver}
            </span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${status.style}`}>{status.label}</span>
          </div>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-gray-500">
            <span className="rounded-md bg-amber-100 px-1.5 py-0.5 font-mono font-semibold text-amber-800">{batch.batchNumber}</span>
            <span>
              Sent {time(batch.sentAt)} by {batch.sentBy?.name || "staff"}
              {batch.closedAt ? ` · closed ${stamp(batch.closedAt)} by ${batch.closedBy?.name || "staff"}` : ""}
              {batch.cancelledAt ? ` · cancelled ${stamp(batch.cancelledAt)} by ${batch.cancelledBy?.name || "staff"}` : ""}
            </span>
            {batch.customerPhone && <span>· {batch.customerPhone}</span>}
          </p>
        </div>
        <div className="text-right">
          {open || cancelled ? (
            <p className={`text-sm font-bold ${cancelled ? "text-gray-400 line-through" : "text-gray-900"}`}>{formatCurrency(batch.valueOut || 0)}</p>
          ) : (
            <p className="text-sm font-bold text-emerald-700">{formatCurrency(batch.valueSold || 0)} sold</p>
          )}
          <p className="text-xs text-gray-500">{open ? "out at cost" : cancelled ? "all back in stock" : `of ${formatCurrency(batch.valueOut || 0)} out`}</p>
        </div>
      </div>
      <ul className="mt-3 divide-y divide-gray-100 rounded-lg border border-gray-100">
        {(batch.items || []).map((item) => {
          const back = Number(item.qtyReturned || 0);
          const sold = Number(item.qtyOut || 0) - back;
          return (
            <li key={`${item.productionId || ""}:${item.productId}`} className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm ${cancelled ? "text-gray-400" : ""}`}>
              <span className="min-w-0 text-gray-800">
                {item.name}
                {item.productionNumber && <span className="ml-2 font-mono text-[11px] text-gray-400">from {item.productionNumber}</span>}
              </span>
              <span className="text-xs text-gray-500">
                out <strong className="text-gray-800">{qty(item.qtyOut)}</strong>
                {batch.status === "closed" && (
                  <>
                    {" "}· back <strong className="text-sky-700">{qty(back)}</strong> · sold <strong className="text-emerald-700">{qty(sold)}</strong>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {(batch.notes || batch.cancelReason) && (
        <p className="mt-2 flex gap-1.5 text-xs text-gray-600">
          <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" /> {[batch.notes, batch.cancelReason].filter(Boolean).join(" · ")}
        </p>
      )}
    </li>
  );
}

export default function BakeryPage() {
  const { confirm, prompt, toast } = useDialog();
  const [dayKey, setDayKey] = useState(getTodayDateKey());
  const router = useRouter();
  const [tab, setTab] = useState("sheet");
  // The dashboard links straight to the report
  useEffect(() => {
    if (TABS.some((entry) => entry.key === router.query.tab)) setTab(router.query.tab);
  }, [router.query.tab]);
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
  const [editDraft, setEditDraft] = useState(null); // { id, lines, notes, reason } while an admin edits a batch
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

  const startEdit = (entry) => {
    const listed = new Map(products.map((product) => [product._id, product]));
    setEditDraft({
      id: entry._id,
      lines: entry.items.map((item) => {
        const id = String(item.productId);
        const product = listed.get(id) || { _id: id, name: item.name, barcode: "", quantity: 0, category: "", onTill: true };
        // Bread already on the batch keeps the cost it was saved with.
        return { key: newRequestId(), qty: String(item.qty), product: { ...product, name: item.name, costPrice: Number(item.unitCost || 0) } };
      }),
      notes: entry.notes || "",
      reason: "",
    });
  };

  const saveEdit = (entry) =>
    run(async () => {
      const draft = editDraft;
      if (!draft?.reason.trim()) {
        notify("error", "Say what the mistake was before saving.");
        return;
      }
      const changes = describeChanges(entry.items, linesToItems(draft.lines));
      const ok = await confirm({
        title: `Save changes to ${entry.batchNumber}?`,
        message: changes.length
          ? `Stock changes now: ${changes.map((change) => `${change.name} ${signed(change.after - change.before)}`).join(", ")}.`
          : "Only the notes change. Stock stays as it is.",
        confirmLabel: "Save changes",
      });
      if (!ok) return;
      await callApi("/api/bakery/production", {
        method: "PUT",
        body: JSON.stringify({
          id: entry._id,
          action: "edit",
          items: draft.lines.filter((line) => line.product || line.qty).map((line) => ({ productId: line.product?._id || "", qty: Number(line.qty) })),
          notes: draft.notes,
          reason: draft.reason,
          updatedAt: entry.updatedAt,
        }),
      });
      setEditDraft(null);
      notify("success", changes.length ? "Stock was moved by the difference." : "Notes updated.", `${entry.batchNumber} corrected`);
    });

  const removeBatch = (entry) =>
    run(async () => {
      const reason = await prompt({
        title: `Remove ${entry.batchNumber}?`,
        message: `Use this when the batch was entered by mistake, for example saved twice. Its bread comes back off stock (${entry.items
          .map((item) => `${item.name} −${qty(item.qty)}`)
          .join(", ")}). The record stays on the list, marked as removed.`,
        placeholder: "Why is it being removed?",
        defaultValue: editDraft?.reason || "",
        confirmLabel: "Remove batch",
        tone: "danger",
        required: true,
      });
      if (reason === null || reason === undefined) return;
      await callApi("/api/bakery/production", {
        method: "PUT",
        body: JSON.stringify({ id: entry._id, action: "void", reason, updatedAt: entry.updatedAt }),
      });
      setEditDraft(null);
      notify("success", "Its bread was taken back off stock.", `${entry.batchNumber} removed`);
    });

  const reportLoss = (event) => {
    event.preventDefault();
    run(async () => {
      const fromBatch = (line) =>
        (data?.openProductions || []).some(
          (entry) => entry._id === line.productionId && entry.lines.some((item) => item.productId === line.product?._id)
        )
          ? line.productionId
          : undefined;
      const items = lossLines
        .filter((line) => line.product || line.qty)
        .map((line) => ({ productId: line.product?._id || "", qty: Number(line.qty), reason: line.reason, notes: line.notes, productionId: fromBatch(line) }));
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

          {tab !== "report" && (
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
                onChange={(event) => {
                  if (!event.target.value) return;
                  setDayKey(event.target.value);
                  setEditDraft(null);
                }}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            <button type="button" onClick={load} className="btn-action-secondary inline-flex items-center justify-center gap-2" disabled={loading}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </div>
          )}

          {loading && !data ? (
            <Loader />
          ) : loadError && !data ? (
            <div className="content-card p-6 text-gray-700">{loadError}</div>
          ) : (
            <>
              {tab !== "report" && (
              <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
                <SummaryCard
                  label="Baking batches"
                  value={formatNumber(totals.bakingBatches || 0)}
                  hint={`${qty(totals.bakedQty)} baked${totals.removedBatches ? ` · ${totals.removedBatches} removed` : ""}`}
                  accent="border-amber-500"
                />
                <SummaryCard label="Baked value" value={formatCurrency(totals.bakedValue || 0)} hint="At cost price" accent="border-orange-500" />
                <SummaryCard
                  label="Batches out"
                  value={formatCurrency(totals.batchValueSold || 0)}
                  hint={
                    totals.batchesOut
                      ? `Sold so far · ${totals.batchesOut} still out (${formatCurrency(totals.batchValueStillOut || 0)})`
                      : totals.batchCount
                        ? `Sold in ${totals.batchCount} batch${totals.batchCount === 1 ? "" : "es"} at cost`
                        : "None sent out"
                  }
                  accent="border-sky-500"
                />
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
              )}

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
                    {entry.key === "batches" && totals.batchesOut > 0 && (
                      <span className="ml-2 rounded-full bg-amber-200 px-2 py-0.5 text-xs text-amber-900">{totals.batchesOut} out</span>
                    )}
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
                          <th className="px-3 py-3 text-right">Sent out</th>
                          <th className="px-3 py-3 text-right">Returned</th>
                          <th className="px-3 py-3 text-right">Sold in batches</th>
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
                                  {row.leftFromBaking > 0 ? ` · ${qty(row.leftFromBaking)} left to send` : ""}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right">{qty(row.sentOut)}</td>
                            <td className="px-3 py-3 text-right text-sky-700">{qty(row.returned)}</td>
                            <td className="px-3 py-3 text-right font-semibold text-emerald-700">
                              {qty(row.soldInBatches)}
                              {row.stillOut > 0 && <span className="block whitespace-nowrap text-xs font-normal text-amber-700">+{qty(row.stillOut)} still out</span>}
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
                    Baked bread goes straight into stock and is sold as units on the till. Batches out go to bakery sales staff
                    and wholesale customers at cost from the {locationName} till (BAKERY tab), only from these baking batches:
                    they leave stock when sent, and what comes back goes back into stock. Every till sells from the same stock,
                    so sales on other tills are shown too. Losses only come off stock once an admin approves them.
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
                    <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
                      <div>
                        <h3 className="font-semibold text-gray-900">Baking batches on {dayKey}</h3>
                        <p className="text-xs text-gray-500">
                          {totals.bakingBatches || 0} batch{totals.bakingBatches === 1 ? "" : "es"} · {qty(totals.bakedQty)} items ·{" "}
                          {formatCurrency(totals.bakedValue || 0)} at cost
                        </p>
                      </div>
                      {!data?.canEditBatches && (data?.production || []).length > 0 && (
                        <p className="text-xs text-gray-500">Spotted a mistake? Ask an admin to correct it.</p>
                      )}
                    </div>
                    {(data?.production || []).length === 0 ? (
                      <div className="rounded-xl border border-dashed border-gray-200 p-6 text-center text-sm text-gray-500">
                        No baking batches saved for this day yet.
                      </div>
                    ) : (
                      <ul className="space-y-3">
                        {data.production.map((entry) => {
                          const editing = editDraft?.id === entry._id;
                          return (
                            <BakingBatchCard
                              key={entry._id}
                              entry={entry}
                              canEdit={Boolean(data.canEditBatches) && !editDraft}
                              editing={editing}
                              onEdit={() => startEdit(entry)}
                            >
                              {editing && (
                                <BatchEditor
                                  entry={entry}
                                  draft={editDraft}
                                  setDraft={setEditDraft}
                                  pickerProps={lineEditorProps}
                                  saving={saving}
                                  onCancel={() => setEditDraft(null)}
                                  onSave={() => saveEdit(entry)}
                                  onRemove={() => removeBatch(entry)}
                                />
                              )}
                            </BakingBatchCard>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {tab === "batches" && (
                <div className="content-card p-5">
                  <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-gray-900">Batches sent out on {dayKey}</h3>
                      <p className="text-xs text-gray-500">
                        {totals.batchCount || 0} batch{totals.batchCount === 1 ? "" : "es"} · {formatCurrency(totals.batchValueOut || 0)} out ·{" "}
                        {formatCurrency(totals.batchValueSold || 0)} sold · {formatCurrency(totals.batchValueReturned || 0)} returned
                        {totals.batchesOut ? ` · ${totals.batchesOut} still out` : ""}
                        {(data?.batches || []).length > (totals.batchCount || 0)
                          ? ` · ${(data?.batches || []).length - (totals.batchCount || 0)} cancelled`
                          : ""}
                      </p>
                    </div>
                    <p className="text-xs text-gray-500">Sent out and closed at the {locationName} till (BAKERY tab), from the baking batches.</p>
                  </div>
                  {(data?.batches || []).length === 0 ? (
                    <div className="rounded-xl border border-dashed border-gray-200 p-6 text-center text-sm text-gray-500">
                      No batches sent out on this day.
                    </div>
                  ) : (
                    <ul className="grid gap-3 xl:grid-cols-2">
                      {data.batches.map((batch) => (
                        <BatchOutCard key={batch._id} batch={batch} />
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {tab === "report" && <BakeryReport />}

              {tab === "losses" && (
                <div className="grid gap-6 lg:grid-cols-2">
                  <form onSubmit={reportLoss} className="content-card space-y-4 p-5">
                    <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900">
                      <PackageMinus className="h-5 w-5 text-red-600" /> Report a loss
                    </h2>
                    <p className="text-sm text-gray-500">
                      Damaged, stale or burnt bread. An admin has to approve it before stock goes down. Pick the baking batch it came
                      from, so the till can&apos;t send that bread out too.
                    </p>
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
                      extra={(line, update) => {
                        // Baking batches of the last week that still have this bread
                        const fromBatches = line.product
                          ? (data?.openProductions || []).filter((entry) => entry.lines.some((item) => item.productId === line.product._id))
                          : [];
                        return (
                          <div className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)]">
                            <select value={line.reason} onChange={(event) => update({ reason: event.target.value })} className="rounded-lg border border-gray-300 px-3 py-2 text-sm">
                              {LOSS_REASONS.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                            </select>
                            <input value={line.notes} onChange={(event) => update({ notes: event.target.value })} placeholder="What happened? (optional)" className="rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                            {fromBatches.length > 0 && (
                              <select
                                value={fromBatches.some((entry) => entry._id === line.productionId) ? line.productionId : ""}
                                onChange={(event) => update({ productionId: event.target.value })}
                                className="rounded-lg border border-gray-300 px-3 py-2 text-sm sm:col-span-2"
                              >
                                <option value="">Not from a particular baking batch</option>
                                {fromBatches.map((entry) => {
                                  const left = entry.lines.find((item) => item.productId === line.product._id)?.left || 0;
                                  return (
                                    <option key={entry._id} value={entry._id}>
                                      From {entry.batchNumber} ({entry.dayKey}) · {qty(left)} left
                                    </option>
                                  );
                                })}
                              </select>
                            )}
                          </div>
                        );
                      }}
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
                                  {loss.reason}{loss.notes ? ` · ${loss.notes}` : ""}{loss.productionNumber ? ` · from ${loss.productionNumber}` : ""} · {loss.dayKey} · by {loss.recordedBy?.name}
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
                                  {loss.reason}{loss.productionNumber ? ` · from ${loss.productionNumber}` : ""} · by {loss.recordedBy?.name}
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
