/**
 * Bakery report (Bakery page → Report): baking, batch-out sales, returns, losses and till
 * sales of bakery bread over a range of days, by day, product, sales person / customer and
 * baking batch, plus every batch still out. Data: GET /api/bakery/report.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, Download, RefreshCw, Store, Truck, User } from "lucide-react";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getTodayDateKey } from "@/lib/dateFilter";

// Chart series: the first three slots of the validated categorical palette, in fixed order
const SERIES = [
  { key: "bakedValue", label: "Baked", color: "#257de0" },
  { key: "soldValue", label: "Sold in batches", color: "#00b894" },
  { key: "returnedValue", label: "Came back", color: "#f47230" },
];

const SECTIONS = [
  { key: "products", label: "By product" },
  { key: "people", label: "By sales person / customer" },
  { key: "bakings", label: "Baking batches" },
  { key: "outstanding", label: "Still out" },
];

const RECIPIENTS = {
  staff: { label: "Sales person", Icon: User, style: "bg-sky-100 text-sky-800" },
  wholesale: { label: "Wholesale", Icon: Store, style: "bg-violet-100 text-violet-800" },
  driver: { label: "Driver", Icon: Truck, style: "bg-gray-100 text-gray-700" },
};

const qty = (value) => formatNumber(value || 0, { maximumFractionDigits: 2 });
const percent = (value) => (value === null || value === undefined ? "—" : `${value}%`);
const shiftDay = (dayKey, days) => new Date(Date.parse(`${dayKey}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const shortDay = (dayKey) =>
  new Date(`${dayKey}T12:00:00+01:00`).toLocaleDateString("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const stamp = (value) =>
  value
    ? new Date(value).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })
    : "";
const compactNaira = (value) => {
  const number = Number(value || 0);
  if (Math.abs(number) >= 1000000) return `₦${formatNumber(number / 1000000, { maximumFractionDigits: 1 })}m`;
  if (Math.abs(number) >= 1000) return `₦${formatNumber(number / 1000, { maximumFractionDigits: 0 })}k`;
  return `₦${formatNumber(number)}`;
};
const age = (hours) => (hours >= 48 ? `${Math.floor(hours / 24)} days` : hours >= 1 ? `${hours} h` : "under 1 h");

function presets(today) {
  const monthStart = `${today.slice(0, 8)}01`;
  return [
    { key: "today", label: "Today", from: today, to: today },
    { key: "yesterday", label: "Yesterday", from: shiftDay(today, -1), to: shiftDay(today, -1) },
    { key: "7", label: "Last 7 days", from: shiftDay(today, -6), to: today },
    { key: "30", label: "Last 30 days", from: shiftDay(today, -29), to: today },
    { key: "month", label: "This month", from: monthStart, to: today },
  ];
}

function Tile({ label, value, hint, tone = "text-gray-900", alert }) {
  return (
    <div className="content-card p-4">
      <p className="text-xs font-semibold text-gray-500">{label}</p>
      <p className={`mt-1 text-xl font-bold ${tone}`}>{value}</p>
      {hint && (
        <p className={`mt-1 flex items-center gap-1 text-xs ${alert ? "font-semibold text-red-600" : "text-gray-500"}`}>
          {alert && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />} {hint}
        </p>
      )}
    </div>
  );
}

function RecipientBadge({ type }) {
  const recipient = RECIPIENTS[type] || RECIPIENTS.driver;
  const { Icon } = recipient;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${recipient.style}`}>
      <Icon className="h-3 w-3" /> {recipient.label}
    </span>
  );
}

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload || {};
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-gray-900">{shortDay(label)}</p>
      {SERIES.map((series) => (
        <p key={series.key} className="flex items-center justify-between gap-4 text-gray-700">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: series.color }} /> {series.label}
          </span>
          <span className="font-semibold tabular-nums text-gray-900">{formatCurrency(row[series.key] || 0)}</span>
        </p>
      ))}
      {row.tillQty > 0 && <p className="mt-1 text-gray-500">Till: {qty(row.tillQty)} sold · {formatCurrency(row.tillRevenue)}</p>}
    </div>
  );
}

const csvCell = (value) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const toCsv = (rows) => rows.map((row) => row.map(csvCell).join(",")).join("\n");

function downloadCsv(report) {
  const sections = [
    [`Bakery report ${report.from} to ${report.to} (${report.location?.name || ""})`],
    [],
    ["By day", "Baked (items)", "Baked value", "Sent out (items)", "Sent value", "Sold (items)", "Sold value", "Came back (items)", "Came back value", "Lost (items)", "Lost value", "Till sold (items)", "Till revenue"],
    ...report.daily.map((day) => [day.dayKey, day.bakedQty, day.bakedValue, day.sentQty, day.sentValue, day.soldQty, day.soldValue, day.returnedQty, day.returnedValue, day.lossQty, day.lossValue, day.tillQty, day.tillRevenue]),
    [],
    ["By product", "Baked", "Sent out", "Sold in batches", "Came back", "Return %", "Lost", "Sold on tills", "Till revenue", "Left to send", "In stock now", "Sold value (batches)"],
    ...report.products.map((row) => [row.name, row.baked, row.sentOut, row.sold, row.returned, row.returnRate ?? "", row.lost, row.tillQty, row.tillRevenue, row.left, row.inStock, row.soldValue]),
    [],
    ["By sales person / customer", "Type", "Batches", "Sent value", "Sold value", "Came back value", "Return %", "Still out value", "Last batch"],
    ...report.people.map((row) => [row.name, RECIPIENTS[row.type]?.label || row.type, row.batches, row.sentValue, row.soldValue, row.returnedValue, row.returnRate ?? "", row.stillOutValue, row.lastSentAt ? new Date(row.lastSentAt).toISOString() : ""]),
  ];
  const blob = new Blob([toCsv(sections)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `bakery-report-${report.from}-to-${report.to}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function BakeryReport() {
  const today = getTodayDateKey();
  const ranges = useMemo(() => presets(today), [today]);
  const [range, setRange] = useState({ key: "7", from: shiftDay(today, -6), to: today });
  const [section, setSection] = useState("products");
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showDays, setShowDays] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/bakery/report?from=${range.from}&to=${range.to}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.success === false) throw new Error(data.message || "Could not load the report.");
      setReport(data);
      setError("");
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [range.from, range.to]);

  useEffect(() => {
    load();
  }, [load]);

  const totals = report?.totals || {};
  const oneDay = report && report.from === report.to;
  const chartData = report?.daily || [];
  const hasChartData = chartData.some((day) => day.bakedValue || day.soldValue || day.returnedValue);
  const oldOut = (report?.outstanding || []).filter((batch) => batch.ageHours >= 24).length;

  return (
    <div className="space-y-6">
      <div className="content-card flex flex-col gap-3 p-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {ranges.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => setRange({ key: preset.key, from: preset.from, to: preset.to })}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold transition ${
                range.key === preset.key ? "bg-amber-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-amber-50"
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-gray-600">
            From
            <input
              type="date"
              value={range.from}
              max={range.to}
              onChange={(event) => event.target.value && setRange({ key: "custom", from: event.target.value, to: range.to })}
              className="mt-1 block rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-gray-600">
            To
            <input
              type="date"
              value={range.to}
              min={range.from}
              max={today}
              onChange={(event) => event.target.value && setRange({ key: "custom", from: range.from, to: event.target.value })}
              className="mt-1 block rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm"
            />
          </label>
          <button type="button" onClick={load} disabled={loading} className="btn-action-secondary inline-flex items-center gap-2">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          <button
            type="button"
            onClick={() => report && downloadCsv(report)}
            disabled={!report}
            className="btn-action-secondary inline-flex items-center gap-2"
          >
            <Download className="h-4 w-4" /> Export CSV
          </button>
        </div>
      </div>

      {error && !report ? (
        <div className="content-card p-6 text-gray-700">{error}</div>
      ) : !report ? (
        <div className="content-card p-6 text-sm text-gray-500">Loading the report…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Tile
              label="Sold in batches"
              value={formatCurrency(totals.soldValue)}
              hint={`${qty(totals.soldQty)} items · ${formatNumber(totals.batches)} batch${totals.batches === 1 ? "" : "es"} · at cost`}
              tone="text-emerald-700"
            />
            <Tile
              label="Sold on the tills"
              value={formatCurrency(totals.tillRevenue)}
              hint={`${qty(totals.tillQty)} bakery items${totals.tillQty ? ` · ${qty(totals.tillHereQty)} at ${report.location?.name || "the bakery"}` : ""}`}
              tone="text-emerald-700"
            />
            <Tile
              label="Baked"
              value={formatCurrency(totals.bakedValue)}
              hint={`${qty(totals.bakedQty)} items in ${formatNumber(totals.bakingBatches)} baking batch${totals.bakingBatches === 1 ? "" : "es"} · at cost`}
            />
            <Tile label="Sell-through" value={percent(totals.sellThrough)} hint="Of the bread baked, sold in batches or on a till" />
            <Tile
              label="Came back"
              value={formatCurrency(totals.returnedValue)}
              hint={`${qty(totals.returnedQty)} items · return rate ${percent(totals.returnRate)}`}
              tone="text-sky-700"
            />
            <Tile
              label="Still out (any day)"
              value={formatCurrency(totals.outstandingValue)}
              hint={oldOut ? `${oldOut} batch${oldOut === 1 ? " is" : "es are"} out over a day` : `${formatNumber(totals.outstandingCount)} not back yet`}
              tone="text-amber-700"
              alert={oldOut > 0}
            />
            <Tile
              label="Losses (approved)"
              value={formatCurrency(totals.lossValue)}
              hint={totals.pendingLossCount ? `${totals.pendingLossCount} waiting for approval (${formatCurrency(totals.pendingLossValue)})` : `${qty(totals.lossQty)} items`}
              tone="text-red-600"
            />
            <Tile label="Left to send" value={`${qty(totals.leftFromBaking)} items`} hint="From these baking batches, not sent out or lost yet" />
          </div>

          <div className="content-card p-5">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold text-gray-900">{oneDay ? `Bakery on ${shortDay(report.from)}` : "Baked, sold and came back, by day"}</h3>
              <p className="text-xs text-gray-500">At cost · batches counted on the day they went out</p>
            </div>
            {hasChartData ? (
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 12, right: 8, left: 4, bottom: 0 }} barGap={2} barCategoryGap="22%">
                    <CartesianGrid vertical={false} stroke="#ececec" />
                    <XAxis dataKey="dayKey" tickFormatter={shortDay} tick={{ fontSize: 11, fill: "#666666" }} axisLine={{ stroke: "#d4d4d4" }} tickLine={false} minTickGap={12} />
                    <YAxis tickFormatter={compactNaira} tick={{ fontSize: 11, fill: "#666666" }} axisLine={false} tickLine={false} width={56} />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: "rgba(0,0,0,0.04)" }} />
                    {/* Legend text stays in the text colour; the square beside it carries the series colour */}
                    <Legend
                      iconType="square"
                      iconSize={10}
                      wrapperStyle={{ fontSize: 12 }}
                      formatter={(value) => <span style={{ color: "#191919" }}>{value}</span>}
                    />
                    {SERIES.map((series) => (
                      <Bar
                        key={series.key}
                        dataKey={series.key}
                        name={series.label}
                        fill={series.color}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={28}
                        isAnimationActive={false}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="py-10 text-center text-sm text-gray-500">No baking or batches in these days.</p>
            )}
            <button type="button" onClick={() => setShowDays((value) => !value)} className="mt-3 text-xs font-semibold text-amber-700 hover:underline">
              {showDays ? "Hide the figures by day" : "Show the figures by day"}
            </button>
            {showDays && (
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                    <tr>
                      <th className="px-3 py-2">Day</th>
                      <th className="px-3 py-2 text-right">Baked</th>
                      <th className="px-3 py-2 text-right">Sent out</th>
                      <th className="px-3 py-2 text-right">Sold in batches</th>
                      <th className="px-3 py-2 text-right">Came back</th>
                      <th className="px-3 py-2 text-right">Losses</th>
                      <th className="px-3 py-2 text-right">Till sales</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 tabular-nums">
                    {chartData.map((day) => (
                      <tr key={day.dayKey}>
                        <td className="px-3 py-2 text-gray-700">{shortDay(day.dayKey)}</td>
                        <td className="px-3 py-2 text-right">{formatCurrency(day.bakedValue)}</td>
                        <td className="px-3 py-2 text-right">{formatCurrency(day.sentValue)}</td>
                        <td className="px-3 py-2 text-right font-semibold text-emerald-700">{formatCurrency(day.soldValue)}</td>
                        <td className="px-3 py-2 text-right text-sky-700">{formatCurrency(day.returnedValue)}</td>
                        <td className="px-3 py-2 text-right text-red-600">{formatCurrency(day.lossValue)}</td>
                        <td className="px-3 py-2 text-right">{formatCurrency(day.tillRevenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="content-card overflow-hidden p-0">
            <div className="flex gap-2 overflow-x-auto border-b border-gray-100 p-3">
              {SECTIONS.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => setSection(entry.key)}
                  className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-semibold transition ${
                    section === entry.key ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                  }`}
                >
                  {entry.label}
                  {entry.key === "outstanding" && report.outstanding.length > 0 && (
                    <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 py-0.5 text-xs text-white">{report.outstanding.length}</span>
                  )}
                </button>
              ))}
            </div>

            {section === "products" && (
              <div className="overflow-x-auto">
                {report.products.length === 0 ? (
                  <p className="p-6 text-sm text-gray-500">No bakery bread in these days.</p>
                ) : (
                  <table className="min-w-full text-sm">
                    <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                      <tr>
                        <th className="px-4 py-3">Product</th>
                        <th className="px-3 py-3 text-right">Baked</th>
                        <th className="px-3 py-3 text-right">Sent out</th>
                        <th className="px-3 py-3 text-right">Sold in batches</th>
                        <th className="px-3 py-3 text-right">Came back</th>
                        <th className="px-3 py-3 text-right">Return %</th>
                        <th className="px-3 py-3 text-right">Lost</th>
                        <th className="px-3 py-3 text-right">Sold on tills</th>
                        <th className="px-3 py-3 text-right">Left to send</th>
                        <th className="px-4 py-3 text-right">In stock now</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 tabular-nums">
                      {report.products.map((row) => (
                        <tr key={row.productId}>
                          <td className="min-w-[160px] px-4 py-3">
                            <p className="font-semibold text-gray-900">{row.name}</p>
                            <p className="text-xs text-gray-500">
                              {formatCurrency(row.soldValue)} in batches{row.tillRevenue ? ` · ${formatCurrency(row.tillRevenue)} on tills` : ""}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-right">{qty(row.baked)}</td>
                          <td className="px-3 py-3 text-right">
                            {qty(row.sentOut)}
                            {row.stillOut > 0 && <span className="block whitespace-nowrap text-xs text-amber-700">{qty(row.stillOut)} out now</span>}
                          </td>
                          <td className="px-3 py-3 text-right font-semibold text-emerald-700">{qty(row.sold)}</td>
                          <td className="px-3 py-3 text-right text-sky-700">{qty(row.returned)}</td>
                          <td className="px-3 py-3 text-right">{percent(row.returnRate)}</td>
                          <td className={`px-3 py-3 text-right ${row.lost ? "text-red-600" : "text-gray-400"}`}>{qty(row.lost)}</td>
                          <td className="px-3 py-3 text-right">{qty(row.tillQty)}</td>
                          <td className="px-3 py-3 text-right">{qty(row.left)}</td>
                          <td className="px-4 py-3 text-right font-semibold">{qty(row.inStock)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {section === "people" && (
              <div className="overflow-x-auto">
                {report.people.length === 0 ? (
                  <p className="p-6 text-sm text-gray-500">No batches went out in these days.</p>
                ) : (
                  <table className="min-w-full text-sm">
                    <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                      <tr>
                        <th className="px-4 py-3">Who</th>
                        <th className="px-3 py-3 text-right">Batches</th>
                        <th className="px-3 py-3 text-right">Sent out</th>
                        <th className="px-3 py-3 text-right">Sold</th>
                        <th className="px-3 py-3 text-right">Came back</th>
                        <th className="px-3 py-3 text-right">Return %</th>
                        <th className="px-3 py-3 text-right">Still out</th>
                        <th className="px-4 py-3 text-right">Last batch</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 tabular-nums">
                      {report.people.map((row) => (
                        <tr key={row.key}>
                          <td className="min-w-[180px] px-4 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-gray-900">{row.name}</span>
                              <RecipientBadge type={row.type} />
                            </div>
                            {row.phone && <p className="text-xs text-gray-500">{row.phone}</p>}
                          </td>
                          <td className="px-3 py-3 text-right">{formatNumber(row.batches)}</td>
                          <td className="px-3 py-3 text-right">{formatCurrency(row.sentValue)}</td>
                          <td className="px-3 py-3 text-right font-semibold text-emerald-700">{formatCurrency(row.soldValue)}</td>
                          <td className="px-3 py-3 text-right text-sky-700">{formatCurrency(row.returnedValue)}</td>
                          <td className="px-3 py-3 text-right">{percent(row.returnRate)}</td>
                          <td className="px-3 py-3 text-right text-amber-700">
                            {row.stillOutValue ? formatCurrency(row.stillOutValue) : "—"}
                            {row.openBatches > 0 && <span className="block text-xs">{row.openBatches} batch{row.openBatches === 1 ? "" : "es"}</span>}
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-gray-500">{stamp(row.lastSentAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {section === "bakings" && (
              <div className="p-4">
                {report.bakings.length === 0 ? (
                  <p className="text-sm text-gray-500">No baking batches in these days.</p>
                ) : (
                  <ul className="space-y-3">
                    {report.bakings.map((entry) => (
                      <li key={entry._id} className="rounded-xl border border-gray-200">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 bg-amber-50/60 px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
                            <span className="rounded-md bg-amber-100 px-2 py-0.5 font-mono font-semibold text-amber-800">{entry.batchNumber}</span>
                            <span>
                              {stamp(entry.createdAt)}
                              {entry.recordedBy ? ` · ${entry.recordedBy}` : ""}
                            </span>
                          </div>
                          <span className="text-xs font-semibold text-gray-700">
                            {qty(entry.usageTotals.sold)} sold · {qty(entry.usageTotals.left)} left of {qty(entry.usageTotals.baked)}
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="min-w-full text-sm">
                            <thead className="text-left text-xs uppercase text-gray-400">
                              <tr>
                                <th className="px-4 py-2">Bread</th>
                                <th className="px-3 py-2 text-right">Baked</th>
                                <th className="px-3 py-2 text-right">Sent out</th>
                                <th className="px-3 py-2 text-right">Out now</th>
                                <th className="px-3 py-2 text-right">Sold</th>
                                <th className="px-3 py-2 text-right">Came back</th>
                                <th className="px-3 py-2 text-right">Lost</th>
                                <th className="px-4 py-2 text-right">Left</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 tabular-nums">
                              {entry.lines.map((line) => (
                                <tr key={line.productId}>
                                  <td className="px-4 py-2 text-gray-900">{line.name}</td>
                                  <td className="px-3 py-2 text-right">{qty(line.baked)}</td>
                                  <td className="px-3 py-2 text-right">{qty(line.sentOut)}</td>
                                  <td className="px-3 py-2 text-right text-amber-700">{qty(line.stillOut)}</td>
                                  <td className="px-3 py-2 text-right font-semibold text-emerald-700">{qty(line.sold)}</td>
                                  <td className="px-3 py-2 text-right text-sky-700">{qty(line.returned)}</td>
                                  <td className="px-3 py-2 text-right text-red-600">{qty(line.lost)}</td>
                                  <td className="px-4 py-2 text-right font-semibold">{qty(line.left)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {section === "outstanding" && (
              <div className="overflow-x-auto">
                {report.outstanding.length === 0 ? (
                  <p className="p-6 text-sm text-gray-500">Every batch is back. Nothing is out.</p>
                ) : (
                  <table className="min-w-full text-sm">
                    <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                      <tr>
                        <th className="px-4 py-3">Batch</th>
                        <th className="px-3 py-3">Who has it</th>
                        <th className="px-3 py-3">Sent</th>
                        <th className="px-3 py-3 text-right">Out for</th>
                        <th className="px-3 py-3 text-right">Items</th>
                        <th className="px-4 py-3 text-right">Value at cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 tabular-nums">
                      {report.outstanding.map((batch) => (
                        <tr key={batch._id} className={batch.ageHours >= 24 ? "bg-red-50/60" : ""}>
                          <td className="px-4 py-3 font-mono text-xs font-semibold text-gray-700">{batch.batchNumber}</td>
                          <td className="px-3 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-gray-900">{batch.name}</span>
                              <RecipientBadge type={batch.recipientType} />
                            </div>
                          </td>
                          <td className="px-3 py-3 text-xs text-gray-500">
                            {stamp(batch.sentAt)}
                            {batch.sentBy ? ` · by ${batch.sentBy}` : ""}
                          </td>
                          <td className={`px-3 py-3 text-right ${batch.ageHours >= 24 ? "font-semibold text-red-600" : "text-gray-700"}`}>{age(batch.ageHours)}</td>
                          <td className="px-3 py-3 text-right">{qty(batch.qtyOut)}</td>
                          <td className="px-4 py-3 text-right font-semibold">{formatCurrency(batch.valueOut)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>

          <p className="text-xs text-gray-500">
            Batches go out at cost from the {report.location?.name || "bakery"} till and are counted on the day they went out. &quot;Sold on
            the tills&quot; is bakery bread rung up as ordinary sales on any till, at its sale price. Return rate is what came back out
            of what went out on closed batches. Losses count once an admin approves them.
          </p>
        </>
      )}
    </div>
  );
}
