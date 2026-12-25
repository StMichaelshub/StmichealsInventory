/**
 * The hotel's sales over time: this period beside the one before it, or split into rooms and
 * everything else. Drawn like the dashboard's Time Period Comparison. Used by the dashboard's Hotel
 * card, Hotel → Overview, Rooms and Hotel Report. Data: GET /api/hotel/report.
 */
import { useEffect, useState } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import { Area, Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import Loader from "@/components/Loader";
import { Choices, LoadError, Panel, callHotelApi, compactNaira, dayAndMonth, dayRange, hotelPeriods, plural, shortDay } from "@/components/hotel/shared";
import { getTodayDateKey } from "@/lib/dateFilter";
import { daysBetween } from "@/lib/periods";
import { formatCurrency } from "@/lib/format";

// Same colours as the dashboard's comparison: this period solid, the one before dashed
const NOW = { color: "#0ea5e9", fill: 0.12 };
const BEFORE = { color: "#8b5cf6", fill: 0.06, dash: "5 4" };
const SPLIT = [
  { key: "roomRevenue", label: "Rooms", color: "#257de0" },
  { key: "otherRevenue", label: "Food, drinks and other", color: "#00b894" },
];
const STEP_LABELS = { hour: "By hour", day: "By day", week: "By week", month: "By month" };

const hourLabel = (key) => {
  const hour = Number(key);
  return `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
};
const monthLabel = (key) => new Date(`${key}-15T12:00:00Z`).toLocaleDateString("en-NG", { month: "short", year: "numeric", timeZone: "UTC" });

/** What a point of the graph covers, in words. */
export function pointLabel(point, by) {
  if (by === "hour") return `${hourLabel(point.key)} to ${hourLabel(Number(point.key) + 1 === 24 ? 0 : Number(point.key) + 1)}`;
  if (by === "day") return shortDay(point.from);
  return dayRange(point.from, point.to);
}

/** What to call the days a report is compared with. */
export function beforeLabel({ from, to, previous }) {
  const days = daysBetween(from, to) + 1;
  if (days === 1) return from === getTodayDateKey() ? "Yesterday" : shortDay(previous.from);
  return daysBetween(previous.from, from) >= 365 ? "A year earlier" : `The ${days} days before`;
}

/** A report's period by name when it is one of these ({ label, from, to }), else its dates. */
export function periodLabel(report, periods) {
  return periods.find((period) => period.from === report.from && period.to === report.to)?.label || dayRange(report.from, report.to);
}

/** Sales of a point or of totals: everything, or the rooms alone. */
const salesOf = (figures, roomsOnly) => (roomsOnly ? figures.roomRevenue : figures.roomRevenue + figures.otherRevenue);

/** Percent change, or null when there was nothing before to compare with. */
export const changePercent = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null);
const signed = (value) => `${value > 0 ? "+" : ""}${value}%`;

export function ChangeBadge({ now, before, label }) {
  const change = changePercent(now, before);
  if (change === null) return null;
  const Icon = change < 0 ? TrendingDown : TrendingUp;
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
      <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-bold ${change < 0 ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>
        <Icon className="h-3 w-3 shrink-0" /> {signed(change)}
      </span>
      {label}
    </span>
  );
}

/** Loads a report and keeps showing the last one while the next loads. */
export function useHotelReport(query) {
  const [state, setState] = useState({ query: "", report: null, error: "" });
  useEffect(() => {
    if (!query) return undefined;
    let current = true;
    callHotelApi(`/api/hotel/report?${query}`)
      .then((report) => current && setState({ query, report, error: "" }))
      .catch((error) => current && setState({ query, report: null, error: error.message }));
    return () => {
      current = false;
    };
  }, [query]);
  return { ...state, loading: Boolean(query) && state.query !== query };
}

const LineKey = ({ color, dash }) => (
  <svg width="18" height="8" aria-hidden="true" className="shrink-0">
    <line x1="0" y1="4" x2="18" y2="4" stroke={color} strokeWidth="2" strokeDasharray={dash} />
  </svg>
);
const BoxKey = ({ color }) => <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color }} />;

function TrendTooltip({ active, payload, by, roomsOnly, split, beforeName }) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  const line = (key, mark, label, value) => (
    <p key={key} className="flex items-center justify-between gap-4 text-gray-600">
      <span className="flex items-center gap-1.5">
        {mark} {label}
      </span>
      <span className="font-semibold tabular-nums text-gray-900">{value}</span>
    </p>
  );
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-gray-900">{pointLabel(point, by)}</p>
      {!point.ahead && line("now", split ? null : <LineKey color={NOW.color} />, "Sales", formatCurrency(point.now))}
      {!point.ahead &&
        !roomsOnly &&
        SPLIT.map((series) => line(series.key, split ? <BoxKey color={series.color} /> : <span className="w-[18px]" />, series.label, formatCurrency(point[series.key])))}
      {!split && line("before", <LineKey color={BEFORE.color} dash={BEFORE.dash} />, by === "hour" ? beforeName : dayRange(point.before.from, point.before.to), formatCurrency(point.then))}
      {by !== "hour" && <p className="mt-1 text-gray-500">{plural(point.nights, "room night")}</p>}
    </div>
  );
}

/** The graph with its key. height: a Tailwind height class. */
export function TrendChart({ report, label, roomsOnly = false, height = "h-[280px] sm:h-[320px]", onStep }) {
  const [view, setView] = useState("line");
  const { by, options } = report.trend;
  const split = view === "split" && !roomsOnly;
  const beforeName = beforeLabel(report);
  const points = report.trend.points.map((point) => ({
    ...point,
    now: point.ahead ? null : salesOf(point, roomsOnly),
    then: salesOf(point.before, roomsOnly),
  }));
  const dot = (color) => (points.length <= 31 ? { r: 3, fill: "#ffffff", stroke: color, strokeWidth: 2, strokeDasharray: "none" } : false);
  const tick = (key) => (by === "hour" ? hourLabel(key) : by === "month" ? monthLabel(key) : dayAndMonth(points.find((point) => point.key === key)?.from || key));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-700">
          {split ? (
            SPLIT.map((series) => (
              <span key={series.key} className="flex items-center gap-1.5">
                <BoxKey color={series.color} /> {series.label}
              </span>
            ))
          ) : (
            <>
              <span className="flex items-center gap-1.5">
                <LineKey color={NOW.color} /> {label}
              </span>
              <span className="flex items-center gap-1.5">
                <LineKey color={BEFORE.color} dash={BEFORE.dash} /> {beforeName}
              </span>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {onStep && options.length > 1 && (
            <Choices small label="Show the graph by" options={options.map((key) => ({ key, label: STEP_LABELS[key] }))} value={by} onChange={onStep} />
          )}
          {!roomsOnly && (
            <Choices
              small
              label="What the graph shows"
              options={[
                { key: "line", label: "Compare" },
                { key: "split", label: "Rooms and other" },
              ]}
              value={view}
              onChange={setView}
            />
          )}
        </div>
      </div>
      <div className={height}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 12, left: 4, bottom: 0 }} barCategoryGap="22%">
            <CartesianGrid vertical={false} stroke="#ececec" />
            <XAxis dataKey="key" tickFormatter={tick} tick={{ fontSize: 11, fill: "#666666" }} axisLine={{ stroke: "#d4d4d4" }} tickLine={false} minTickGap={16} />
            <YAxis tickFormatter={compactNaira} tick={{ fontSize: 11, fill: "#666666" }} axisLine={false} tickLine={false} width={56} />
            <Tooltip
              content={<TrendTooltip by={by} roomsOnly={roomsOnly} split={split} beforeName={beforeName} />}
              cursor={split ? { fill: "rgba(0,0,0,0.04)" } : { stroke: "#9ca3af", strokeWidth: 1 }}
            />
            {split
              ? SPLIT.map((series, index) => (
                  <Bar
                    key={series.key}
                    dataKey={series.key}
                    stackId="sales"
                    fill={series.color}
                    stroke="#ffffff"
                    strokeWidth={1}
                    radius={index === SPLIT.length - 1 ? [4, 4, 0, 0] : 0}
                    maxBarSize={24}
                    isAnimationActive={false}
                  />
                ))
              : [
                  <Area
                    key="then"
                    type="monotone"
                    dataKey="then"
                    stroke={BEFORE.color}
                    strokeWidth={2}
                    strokeDasharray={BEFORE.dash}
                    fill={BEFORE.color}
                    fillOpacity={BEFORE.fill}
                    dot={dot(BEFORE.color)}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />,
                  <Area
                    key="now"
                    type="monotone"
                    dataKey="now"
                    stroke={NOW.color}
                    strokeWidth={2}
                    fill={NOW.color}
                    fillOpacity={NOW.fill}
                    dot={dot(NOW.color)}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />,
                ]}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** The four figures over the graph: this period, the one before, the difference and the change. */
function Comparison({ report, label, roomsOnly }) {
  const now = salesOf(report.totals, roomsOnly);
  const before = salesOf(report.previous.totals, roomsOnly);
  const difference = now - before;
  const change = changePercent(now, before);
  const up = difference >= 0;
  const detail = (totals) => (roomsOnly ? plural(totals.nights, "room night") : `Rooms ${compactNaira(totals.roomRevenue)} · other ${compactNaira(totals.otherRevenue)}`);
  const good = { box: "border-emerald-200 bg-emerald-50", label: "text-emerald-700", value: "text-emerald-700" };
  const bad = { box: "border-red-200 bg-red-50", label: "text-red-600", value: "text-red-600" };
  const cards = [
    { key: "now", label, value: formatCurrency(now), detail: detail(report.totals), box: "border-sky-200 bg-sky-50", labelClass: "text-sky-700", valueClass: "text-sky-800" },
    { key: "before", label: beforeLabel(report), value: formatCurrency(before), detail: detail(report.previous.totals), box: "border-purple-200 bg-purple-50", labelClass: "text-purple-700", valueClass: "text-purple-800" },
    ...[
      { key: "difference", label: "Difference", value: `${difference > 0 ? "+" : ""}${formatCurrency(difference)}` },
      { key: "change", label: "Change", value: change === null ? "N/A" : signed(change), detail: change === null ? "Nothing sold before to compare with" : "" },
    ].map((card) => ({ ...card, box: (up ? good : bad).box, labelClass: (up ? good : bad).label, valueClass: (up ? good : bad).value })),
  ];
  return (
    <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((card) => (
        <div key={card.key} className={`rounded-xl border p-4 ${card.box}`}>
          <p className={`text-xs font-medium ${card.labelClass}`}>{card.label}</p>
          <p className={`mt-1 text-xl font-bold ${card.valueClass}`}>{card.value}</p>
          {card.detail && <p className="mt-0.5 text-xs text-gray-600">{card.detail}</p>}
        </div>
      ))}
    </div>
  );
}

/** The whole panel, for a report that is already loaded. controls: what sits at the right of its title. */
export function SalesTrendPanel({ title = "Sales over time", report, label, busy = false, roomsOnly = false, controls, onStep, empty }) {
  const nothing = salesOf(report.totals, roomsOnly) === 0 && salesOf(report.previous.totals, roomsOnly) === 0;
  return (
    <Panel title={title} subtitle={`${dayRange(report.from, report.to)}, beside ${dayRange(report.previous.from, report.previous.to)}`} action={controls}>
      <div className={busy ? "opacity-60 transition-opacity" : "transition-opacity"}>
        {nothing ? (
          <p className="py-10 text-center text-sm text-gray-500">{empty || "Nothing was sold in these days, or in the ones before."}</p>
        ) : (
          <>
            <Comparison report={report} label={label} roomsOnly={roomsOnly} />
            <TrendChart report={report} label={label} roomsOnly={roomsOnly} onStep={onStep} />
          </>
        )}
      </div>
    </Panel>
  );
}

/** The panel with its own period, loading its own figures. refreshKey: change it to load again. */
export default function HotelSales({ title, roomsOnly, refreshKey = "" }) {
  const periods = hotelPeriods();
  const [periodKey, setPeriodKey] = useState("30");
  const [step, setStep] = useState("");
  const [tries, setTries] = useState(0);
  const period = periods.find((entry) => entry.key === periodKey);
  const state = useHotelReport(`from=${period.from}&to=${period.to}&by=${step}&r=${refreshKey}-${tries}`);

  const controls = (
    <label className="text-xs font-medium text-gray-600">
      <span className="sr-only">Period</span>
      <select
        className="form-select !w-auto !py-2 pr-8 text-sm"
        value={periodKey}
        onChange={(event) => {
          setPeriodKey(event.target.value);
          setStep("");
        }}
      >
        {periods.map((entry) => (
          <option key={entry.key} value={entry.key}>
            {entry.label}
          </option>
        ))}
      </select>
    </label>
  );

  if (state.report) {
    // While the next period loads, the last one stays, under its own name
    const label = periodLabel(state.report, [period, ...periods]);
    return <SalesTrendPanel title={title} report={state.report} label={label} busy={state.loading} roomsOnly={roomsOnly} controls={controls} onStep={setStep} />;
  }
  if (state.error && !state.loading) return <LoadError message={state.error} onRetry={() => setTries(tries + 1)} />;
  return (
    <div className="content-card text-center">
      <Loader size="md" text="Loading the sales..." />
    </div>
  );
}
