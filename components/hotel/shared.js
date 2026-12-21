/** Pieces shared by the Hotel pages: requests, dates, tiles, the period bar, the pop-up and the chart. */
import { useEffect, useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, X } from "lucide-react";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getTodayDateKey } from "@/lib/dateFilter";

export async function callHotelApi(url, body) {
  const response = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) throw new Error(data.message || data.error || "Something went wrong. Please try again.");
  return data;
}

export const shiftDay = (key, days) => new Date(Date.parse(`${key}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
export const shortDay = (key) =>
  key ? new Date(`${key}T12:00:00Z`).toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "";
const chartDay = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-NG", { day: "numeric", month: "short", timeZone: "UTC" });
export const stampDay = (value) =>
  value ? new Date(value).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" }) : "";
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
    <div className="content-card !p-4">
      <p className="text-xs font-semibold text-gray-500">{label}</p>
      <p className="mt-1 text-xl font-bold text-gray-900">{value}</p>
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

/** Quick periods plus From / To. value: { key, from, to } */
export function PeriodBar({ value, onChange, children }) {
  const today = getTodayDateKey();
  const presets = useMemo(
    () => [
      { key: "today", label: "Today", from: today, to: today },
      { key: "yesterday", label: "Yesterday", from: shiftDay(today, -1), to: shiftDay(today, -1) },
      { key: "7", label: "Last 7 days", from: shiftDay(today, -6), to: today },
      { key: "30", label: "Last 30 days", from: shiftDay(today, -29), to: today },
      { key: "month", label: "This month", from: `${today.slice(0, 8)}01`, to: today },
    ],
    [today]
  );
  return (
    <div className="content-card flex flex-col gap-3 !p-4 lg:flex-row lg:items-end lg:justify-between">
      <div className="flex flex-wrap gap-2">
        {presets.map((preset) => (
          <button
            key={preset.key}
            type="button"
            onClick={() => onChange(preset)}
            aria-pressed={value.key === preset.key}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold transition ${
              value.key === preset.key ? "bg-sky-700 text-white" : "bg-gray-100 text-gray-700 hover:bg-sky-50"
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>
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

export function Modal({ title, subtitle, onClose, children }) {
  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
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

// The first two slots of the validated chart palette, in fixed order
export const HOTEL_SERIES = [
  { key: "roomRevenue", label: "Rooms", color: "#257de0" },
  { key: "otherRevenue", label: "Food, drinks and other", color: "#00b894" },
];

function TakingsTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const day = payload[0].payload;
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-gray-900">{shortDay(label)}</p>
      {HOTEL_SERIES.map((series) => (
        <p key={series.key} className="flex items-center justify-between gap-4 text-gray-700">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: series.color }} /> {series.label}
          </span>
          <span className="font-semibold tabular-nums text-gray-900">{formatCurrency(day[series.key])}</span>
        </p>
      ))}
      <p className="mt-1 text-gray-500">{plural(day.nights, "room night")}</p>
    </div>
  );
}

/** Hotel sales by day, rooms and everything else stacked. */
export function TakingsChart({ daily, className = "h-72" }) {
  return (
    <div className={className}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={daily} margin={{ top: 8, right: 8, left: 4, bottom: 0 }} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke="#ececec" />
          <XAxis
            dataKey="dayKey"
            tickFormatter={chartDay}
            tick={{ fontSize: 11, fill: "#666666" }}
            axisLine={{ stroke: "#d4d4d4" }}
            tickLine={false}
            minTickGap={12}
          />
          <YAxis tickFormatter={compactNaira} tick={{ fontSize: 11, fill: "#666666" }} axisLine={false} tickLine={false} width={56} />
          <Tooltip content={<TakingsTooltip />} cursor={{ fill: "rgba(0,0,0,0.04)" }} />
          <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span style={{ color: "#191919" }}>{value}</span>} />
          {HOTEL_SERIES.map((series, index) => (
            <Bar
              key={series.key}
              dataKey={series.key}
              name={series.label}
              stackId="takings"
              fill={series.color}
              stroke="#ffffff"
              strokeWidth={1}
              radius={index === HOTEL_SERIES.length - 1 ? [4, 4, 0, 0] : 0}
              maxBarSize={28}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
