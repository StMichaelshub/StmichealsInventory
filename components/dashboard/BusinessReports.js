/**
 * Home dashboard: the Bakery and the Hotel for the period chosen above, each with its main figures,
 * a chart and a link to its full report. Each card shows only to people allowed to see that report,
 * and follows the location filter (the bakery works from the Warehouse). The Hotel card can also show
 * a longer period of its own.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, BedDouble, Croissant } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChangeBadge, TrendChart, periodLabel, useHotelReport } from "@/components/hotel/SalesTrend";
import { callHotelApi, compactNaira, hotelPeriods, percent, plural, shortDay } from "@/components/hotel/shared";
import { useAuth } from "@/lib/useAuth";
import { PERIOD_LABELS, getPeriodDays } from "@/lib/periods";
import { LOCATION_SCOPES } from "@/lib/locationScope";
import { formatCurrency, formatNumber } from "@/lib/format";

// Same colours and order as Bakery → Report
const BAKERY_SERIES = [
  { key: "bakedValue", label: "Baked", color: "#257de0" },
  { key: "soldValue", label: "Sold in batches", color: "#00b894" },
];

// The periods the Hotel card offers besides the dashboard's own
const LONGER_PERIODS = ["7", "30", "90", "365"];

function useReport(url) {
  const [state, setState] = useState({ url: "", report: null, error: "" });
  useEffect(() => {
    if (!url) return undefined;
    let current = true;
    callHotelApi(url)
      .then((report) => current && setState({ url, report, error: "" }))
      .catch((error) => current && setState({ url, report: null, error: error.message }));
    return () => {
      current = false;
    };
  }, [url]);
  return { ...state, loading: state.url !== url };
}

function Card({ title, Icon, href, figures, state, empty, children, footer, controls }) {
  return (
    <section className="flex flex-col overflow-hidden border border-gray-200 bg-white" style={{ borderRadius: "var(--radius-lg)" }}>
      <div className="flex min-h-[58px] items-center justify-between gap-3 border-b border-gray-200 px-5 py-3">
        <h2 className="flex items-center gap-2 text-sm font-bold text-gray-900">
          <Icon className="h-4 w-4 text-gray-500" /> {title}
        </h2>
        <div className="flex items-center gap-3">
          {controls}
          <Link href={href} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-sky-700 hover:underline">
            Full report <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
      {state.loading && !state.report ? (
        <p className="px-5 py-10 text-center text-sm text-gray-500">Loading…</p>
      ) : !state.report ? (
        <p className="px-5 py-10 text-center text-sm text-gray-600">{state.error}</p>
      ) : (
        <div className={`flex flex-1 flex-col gap-4 p-5 transition-opacity ${state.loading ? "opacity-60" : ""}`}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            {figures(state.report).map((figure) => (
              <div key={figure.label}>
                <dt className="text-xs font-medium text-gray-500">{figure.label}</dt>
                <dd className="mt-0.5 text-lg font-bold leading-tight text-gray-900">{figure.value}</dd>
                {figure.change && (
                  <dd className="mt-1">
                    <ChangeBadge {...figure.change} />
                  </dd>
                )}
                {figure.hint && <dd className={`text-xs ${figure.alert ? "font-semibold text-red-600" : "text-gray-500"}`}>{figure.hint}</dd>}
              </div>
            ))}
          </dl>
          {empty(state.report) ? <p className="py-8 text-center text-sm text-gray-500">{empty(state.report)}</p> : children(state.report)}
          <p className="mt-auto border-t border-gray-100 pt-3 text-xs text-gray-600">{footer(state.report)}</p>
        </div>
      )}
    </section>
  );
}

function BakeryTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const day = payload[0].payload;
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-gray-900">{shortDay(label)}</p>
      {BAKERY_SERIES.map((series) => (
        <p key={series.key} className="flex items-center justify-between gap-4 text-gray-700">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: series.color }} /> {series.label}
          </span>
          <span className="font-semibold tabular-nums text-gray-900">{formatCurrency(day[series.key])}</span>
        </p>
      ))}
      <p className="mt-1 text-gray-500">Sold on tills: {formatCurrency(day.tillRevenue)}</p>
    </div>
  );
}

function BakeryChart({ daily }) {
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={daily} margin={{ top: 8, right: 8, left: 4, bottom: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke="#ececec" />
          <XAxis
            dataKey="dayKey"
            tickFormatter={(key) => shortDay(key).replace(/^\w+,?\s/, "")}
            tick={{ fontSize: 11, fill: "#666666" }}
            axisLine={{ stroke: "#d4d4d4" }}
            tickLine={false}
            minTickGap={12}
          />
          <YAxis tickFormatter={compactNaira} tick={{ fontSize: 11, fill: "#666666" }} axisLine={false} tickLine={false} width={56} />
          <Tooltip content={<BakeryTooltip />} cursor={{ fill: "rgba(0,0,0,0.04)" }} />
          <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span style={{ color: "#191919" }}>{value}</span>} />
          {BAKERY_SERIES.map((series) => (
            <Bar key={series.key} dataKey={series.key} name={series.label} fill={series.color} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const bakeryFigures = ({ totals }) => [
  { label: "Sold in batches", value: formatCurrency(totals.soldValue), hint: `${plural(totals.soldQty, "item")}, at cost` },
  { label: "Sold on the tills", value: formatCurrency(totals.tillRevenue), hint: plural(totals.tillQty, "item") },
  { label: "Baked", value: formatCurrency(totals.bakedValue), hint: `${plural(totals.bakedQty, "item")}, at cost` },
  { label: "Lost", value: formatCurrency(totals.lossValue), hint: plural(totals.lossQty, "item") },
];

const bakeryFooter = ({ totals }) =>
  [
    totals.outstandingCount
      ? `${plural(totals.outstandingCount, "batch", "batches")} still out, worth ${formatCurrency(totals.outstandingValue)}`
      : "No batches still out",
    totals.pendingLossCount ? `${plural(totals.pendingLossCount, "loss", "losses")} waiting for approval` : "",
  ]
    .filter(Boolean)
    .join(" · ");

const hotelFigures = ({ totals, previous }) => [
  { label: "Hotel sales", value: formatCurrency(totals.revenue), change: { now: totals.revenue, before: previous.totals.revenue } },
  { label: "Rooms", value: formatCurrency(totals.roomRevenue), hint: plural(totals.nights, "night") },
  { label: "Food, drinks, other", value: formatCurrency(totals.otherRevenue), hint: plural(totals.otherSales, "sale") },
  { label: "Rooms filled", value: percent(totals.occupancy), hint: `of ${plural(totals.roomNightsAvailable, "room night")}` },
];

const hotelFooter = ({ now }) =>
  [
    `Now: ${formatNumber(now.available)} of ${plural(now.rooms, "room")} free, ${formatNumber(now.occupied)} occupied, ${formatNumber(now.reserved)} held`,
    now.requests ? `${plural(now.requests, "reservation request")} waiting for an answer` : "",
  ]
    .filter(Boolean)
    .join(" · ");

const isAt = (location, scope) => location === "All" || LOCATION_SCOPES[scope].match.test(location || "");

export default function BusinessReports({ period, customRange, location = "All", refreshKey = "" }) {
  const { hasPermission } = useAuth();
  const days = getPeriodDays(period, customRange);
  const showBakery = hasPermission("bakery") && isAt(location, "warehouse");
  const showHotel = hasPermission("hotel.report") && isAt(location, "hotel");
  // The dashboard's Refresh loads these again too
  const query = days ? `from=${days.from}&to=${days.to}&r=${refreshKey}` : "";
  const bakery = useReport(query && showBakery ? `/api/bakery/report?${query}` : "");
  const [ownPeriod, setOwnPeriod] = useState("");
  const longer = hotelPeriods().filter((entry) => LONGER_PERIODS.includes(entry.key));
  const hotelDays = longer.find((entry) => entry.key === ownPeriod) || days;
  const hotel = useHotelReport(hotelDays && showHotel ? `from=${hotelDays.from}&to=${hotelDays.to}&r=${refreshKey}` : "");
  const dashboardPeriod = PERIOD_LABELS[period] || "Chosen dates";
  if (!days || (!showBakery && !showHotel)) return null;

  return (
    <section aria-label="Bakery and hotel" className={`grid grid-cols-1 gap-4 ${showBakery && showHotel ? "lg:grid-cols-2" : ""}`}>
      {showBakery && (
        <Card
          title="Bakery"
          Icon={Croissant}
          href="/bakery?tab=report"
          state={bakery}
          figures={bakeryFigures}
          footer={bakeryFooter}
          empty={({ daily }) => (daily.some((day) => day.bakedValue || day.soldValue) ? "" : "No baking or batches in this period.")}
        >
          {({ daily }) => <BakeryChart daily={daily} />}
        </Card>
      )}
      {showHotel && (
        <Card
          title="Hotel"
          Icon={BedDouble}
          href="/hotel/report"
          state={hotel}
          figures={hotelFigures}
          footer={hotelFooter}
          empty={({ totals, previous }) => (totals.revenue > 0 || previous.totals.revenue > 0 ? "" : "No hotel sales in this period, or the one before.")}
          controls={
            <select
              aria-label="Period for the Hotel card"
              className="rounded border border-gray-200 bg-white py-1.5 pl-2 pr-7 text-xs font-medium text-gray-700"
              value={ownPeriod}
              onChange={(event) => setOwnPeriod(event.target.value)}
            >
              <option value="">{dashboardPeriod}</option>
              {longer.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {entry.label}
                </option>
              ))}
            </select>
          }
        >
          {(report) => (
            <TrendChart
              report={report}
              label={periodLabel(report, [{ label: dashboardPeriod, ...days }, ...longer])}
              height="h-56"
            />
          )}
        </Card>
      )}
    </section>
  );
}
