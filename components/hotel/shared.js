/** Pieces shared by the Hotel pages: requests, dates, tiles, panels, tables, the period bar and the pop-up. */
import { useEffect } from "react";
import { AlertTriangle, X } from "lucide-react";
import { formatNumber } from "@/lib/format";
import { getTodayDateKey } from "@/lib/dateFilter";

export async function callHotelApi(url, body, method = "POST") {
  const response = await fetch(url, body ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) throw new Error(data.message || data.error || "Something went wrong. Please try again.");
  return data;
}

export const shiftDay = (key, days) => new Date(Date.parse(`${key}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
export const shortDay = (key) =>
  key ? new Date(`${key}T12:00:00Z`).toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "";
export const dayAndMonth = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-NG", { day: "numeric", month: "short", timeZone: "UTC" });
/** "25 Dec 2026", or "19 Dec to 25 Dec 2026" */
export const dayRange = (from, to) => {
  const year = (key) => key.slice(0, 4);
  const last = `${dayAndMonth(to)} ${year(to)}`;
  if (from === to) return last;
  return `${dayAndMonth(from)}${year(from) === year(to) ? "" : ` ${year(from)}`} to ${last}`;
};
export const stampDay = (value) =>
  value ? new Date(value).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" }) : "";
/** "14:30" as "2:30 pm", "12:00" as "12 noon" */
export const timeText = (time) => {
  const [hour, minute] = String(time || "").split(":").map(Number);
  if (hour === 12 && !minute) return "12 noon";
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "am" : "pm"}`;
};
export const plural = (count, one, many = `${one}s`) => `${formatNumber(count || 0)} ${count === 1 ? one : many}`;
export const percent = (value) => (value === null || value === undefined ? "—" : `${value}%`);
export const compactNaira = (value) => {
  const number = Number(value || 0);
  if (Math.abs(number) >= 1000000) return `₦${formatNumber(number / 1000000, { maximumFractionDigits: 1 })}m`;
  if (Math.abs(number) >= 1000) return `₦${formatNumber(number / 1000, { maximumFractionDigits: 0 })}k`;
  return `₦${formatNumber(number)}`;
};

export function Tile({ label, value, hint, alert }) {
  return (
    <div className="stat-card">
      <p className="stat-card-label !mt-0">{label}</p>
      <p className="stat-card-value mt-1 break-words">{value}</p>
      {hint && (
        <p className={`mt-1 flex items-center gap-1 text-xs ${alert ? "font-semibold text-red-600" : "text-gray-500"}`}>
          {alert && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />} {hint}
        </p>
      )}
    </div>
  );
}

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="page-header">
      <div>
        <h1 className="page-title">{title}</h1>
        <p className="page-subtitle">{subtitle}</p>
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** A card with a title bar, as on the dashboard. action: what sits at the right of the title. */
export function Panel({ title, subtitle, Icon, action, className = "", bodyClassName = "p-5", children }) {
  return (
    <section className={`content-card flex flex-col overflow-hidden !p-0 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-5 py-3.5">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-gray-900">
            {Icon && <Icon className="h-4 w-4 text-gray-500" />} {title}
          </h2>
          {subtitle && <p className="mt-0.5 text-xs text-gray-500">{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className={`flex-1 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

/** The app's blue-headed table. columns: [{ label, value(row), right? }] */
export function DataTable({ columns, rows, rowKey, empty }) {
  if (rows.length === 0) return <p className="px-4 py-10 text-center text-sm text-gray-500">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="data-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.label} className={column.right ? "!text-right" : ""}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column, index) => (
                <td key={column.label} className={`${column.right ? "text-right tabular-nums" : ""} ${index === 0 ? "font-semibold !text-gray-900" : ""}`}>
                  {column.value(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A row of buttons where one is on. options: [{ key, label }] */
export function Choices({ options, value, onChange, small, label }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          onClick={() => onChange(option.key)}
          aria-pressed={value === option.key}
          className={`rounded-full font-semibold transition ${small ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"} ${
            value === option.key ? "bg-sky-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-sky-50"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function LoadError({ message, onRetry }) {
  return (
    <div className="content-card flex flex-col items-start gap-3 text-sm text-gray-700">
      <p>{message}</p>
      <button type="button" onClick={onRetry} className="btn-action-secondary">
        Try again
      </button>
    </div>
  );
}

/** The first day of the month this many months before a day's own month. */
const monthsBack = (key, months) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 - months, 1, 12)).toISOString().slice(0, 10);

/** The periods the hotel's figures can be shown for: [{ key, label, from, to }] */
export const hotelPeriods = (today = getTodayDateKey()) => [
  { key: "today", label: "Today", from: today, to: today },
  { key: "yesterday", label: "Yesterday", from: shiftDay(today, -1), to: shiftDay(today, -1) },
  { key: "7", label: "Last 7 days", from: shiftDay(today, -6), to: today },
  { key: "30", label: "Last 30 days", from: shiftDay(today, -29), to: today },
  { key: "month", label: "This month", from: `${today.slice(0, 8)}01`, to: today },
  // Thirteen full weeks, and twelve months counted from the first of a month, so the graph has no part-weeks or part-months at its start
  { key: "90", label: "Last 3 months", from: shiftDay(today, -90), to: today },
  { key: "365", label: "Last 12 months", from: monthsBack(today, 11), to: today },
];

/** Quick periods plus From / To. value: { key, from, to } */
export function PeriodBar({ value, onChange, children }) {
  const today = getTodayDateKey();
  const presets = hotelPeriods(today);
  return (
    <div className="content-card flex flex-col gap-4 !p-4">
      <Choices label="Period" options={presets} value={value.key} onChange={(key) => onChange(presets.find((preset) => preset.key === key))} />
      <div className="flex flex-wrap items-end gap-2">
        {[
          { label: "From", key: "from", max: value.to },
          { label: "To", key: "to", min: value.from, max: today },
        ].map((field) => (
          <label key={field.key} className="text-xs font-medium text-gray-600">
            {field.label}
            <input
              type="date"
              value={value[field.key]}
              min={field.min}
              max={field.max}
              onChange={(event) => event.target.value && onChange({ ...value, key: "custom", [field.key]: event.target.value })}
              className="mt-1 block rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm"
            />
          </label>
        ))}
        {children}
      </div>
    </div>
  );
}

/** keepOpen: only its own buttons close it, so a stray click can't lose what was entered. */
export function Modal({ title, subtitle, onClose, keepOpen = false, children }) {
  useEffect(() => {
    if (keepOpen) return undefined;
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keepOpen, onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onMouseDown={(event) => !keepOpen && event.target === event.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-label={title} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-gray-200 bg-white px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-gray-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-gray-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export const Field = ({ label, hint, children }) => (
  <label className="block text-sm font-medium text-gray-700">
    {label}
    <span className="mt-1 block">{children}</span>
    {hint && <span className="mt-1 block text-xs font-normal text-gray-500">{hint}</span>}
  </label>
);
