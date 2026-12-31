/**
 * Hotel → Hotel Report: room and other sales, occupancy and nights over a range of days, beside the
 * same number of days before, by room, product and time. Data: GET /api/hotel/report.
 */
import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import Loader from "@/components/Loader";
import { SalesTrendPanel, beforeLabel, periodLabel, pointLabel, useHotelReport } from "@/components/hotel/SalesTrend";
import { Choices, DataTable, LoadError, PageHeader, PeriodBar, Tile, hotelPeriods, percent, plural, shiftDay } from "@/components/hotel/shared";
import { getTodayDateKey } from "@/lib/dateFilter";
import { formatCurrency, formatNumber } from "@/lib/format";

const STEP_LABELS = { hour: "By hour", day: "By day", week: "By week", month: "By month" };
const STEP_COLUMNS = { hour: "Hour", day: "Day", week: "Week", month: "Month" };

const csvCell = (value) => {
  const cell = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
};

/** What a whole flat was sold for is on its own row; its nights count for each of its rooms too. */
const roomLabel = (room) => (room.isFlat ? `${room.name} (whole flat)` : room.name);

function downloadCsv(report) {
  const { totals } = report;
  const rows = [
    [`Hotel report ${report.from} to ${report.to}`],
    ["Sales", totals.revenue, "Rooms", totals.roomRevenue, "Food, drinks and other", totals.otherRevenue],
    ["Room nights", totals.nights, "Occupancy %", totals.occupancy ?? "", "Average a night", totals.averageRate],
    [],
    ["Day", "Rooms", "Food, drinks and other", "Room nights"],
    ...report.daily.map((day) => [day.dayKey, day.roomRevenue, day.otherRevenue, day.nights]),
    [],
    ["Room", "Price", "Nights", "Occupancy %", "Sales"],
    ...report.rooms.map((room) => [roomLabel(room), room.rate, room.nights, room.occupancy ?? "", room.revenue]),
    [],
    ["Product", "Sold", "Sales"],
    ...report.products.map((product) => [product.name, product.qty, product.revenue]),
  ];
  const url = URL.createObjectURL(new Blob([rows.map((row) => row.map(csvCell).join(",")).join("\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `hotel-report-${report.from}-to-${report.to}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function HotelReportPage() {
  const today = getTodayDateKey();
  const [range, setRange] = useState({ key: "30", from: shiftDay(today, -29), to: today });
  const [step, setStep] = useState("");
  const [section, setSection] = useState("rooms");
  const [tries, setTries] = useState(0);
  const { report, error, loading } = useHotelReport(`from=${range.from}&to=${range.to}&by=${step}&r=${tries}`);
  const reload = () => setTries(tries + 1);
  const changeRange = (next) => {
    setRange(next);
    setStep("");
  };

  const totals = report?.totals;
  const reserved = totals ? [...Object.values(totals.stays), ...Object.values(totals.tables)].reduce((sum, count) => sum + count, 0) : 0;
  const by = report?.trend.by;
  const sales = (figures) => figures.roomRevenue + figures.otherRevenue;
  return (
    <div className="page-container">
      <div className="page-content space-y-6">
        <PageHeader title="Hotel Report" subtitle="Sales at the Hotel, and how full the rooms are." />
        <PeriodBar value={range} onChange={changeRange}>
          <button type="button" onClick={reload} disabled={loading} className="btn-action-secondary inline-flex items-center gap-2">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          <button type="button" onClick={() => downloadCsv(report)} disabled={!report || loading} className="btn-action-secondary inline-flex items-center gap-2 disabled:opacity-50">
            <Download className="h-4 w-4" /> Export CSV
          </button>
        </PeriodBar>

        {!report && error && !loading ? (
          <LoadError message={error} onRetry={reload} />
        ) : !report ? (
          <div className="content-card text-center">
            <Loader size="md" text="Loading the report..." />
          </div>
        ) : (
          <div className={`space-y-6 transition-opacity ${loading ? "opacity-60" : ""}`}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Tile label="Hotel sales" value={formatCurrency(totals.revenue)} hint="Rooms and everything else" />
              <Tile label="Rooms" value={formatCurrency(totals.roomRevenue)} hint={plural(totals.roomSales, "sale")} />
              <Tile label="Food, drinks and other" value={formatCurrency(totals.otherRevenue)} hint={plural(totals.otherSales, "sale")} />
              <Tile
                label="Rooms filled"
                value={percent(totals.occupancy)}
                hint={`${formatNumber(totals.nights)} of ${plural(totals.roomNightsAvailable, "room night")}`}
              />
              <Tile label="Average a night" value={formatCurrency(totals.averageRate)} hint="Room sales over nights" />
              <Tile label="New reservations" value={formatNumber(reserved)} hint={`${formatNumber(totals.stays.cancelled + totals.tables.cancelled)} cancelled`} />
            </div>

            <SalesTrendPanel
              report={report}
              label={periodLabel(report, hotelPeriods(today))}
              onStep={setStep}
              empty={`No hotel sales in these days, or in the ones before. Sales show here when they are made on a till signed in at the ${report.location.name}, or when a stay is marked completed.`}
            />

            <div className="content-card overflow-hidden !p-0">
              <div className="border-b border-gray-200 px-4 py-3">
                <Choices
                  label="What to list"
                  options={[
                    { key: "rooms", label: "By room" },
                    { key: "products", label: "Food, drinks and other" },
                    { key: "time", label: STEP_LABELS[by] },
                  ]}
                  value={section}
                  onChange={setSection}
                />
              </div>
              {section === "rooms" && (
                <DataTable
                  rowKey={(room) => room.roomId}
                  rows={report.rooms}
                  empty="There are no rooms yet. Add them in Rooms."
                  columns={[
                    { label: "Room", value: roomLabel },
                    { label: "Price a night", right: true, value: (room) => formatCurrency(room.rate) },
                    { label: "Nights", right: true, value: (room) => formatNumber(room.nights) },
                    { label: "Filled", right: true, value: (room) => percent(room.occupancy) },
                    { label: "Sales", right: true, value: (room) => formatCurrency(room.revenue) },
                  ]}
                />
              )}
              {section === "products" && (
                <DataTable
                  rowKey={(product) => product.productId || product.name}
                  rows={report.products}
                  empty="Nothing but rooms was sold at the Hotel in these days."
                  columns={[
                    { label: "Product", value: (product) => product.name },
                    { label: "Sold", right: true, value: (product) => formatNumber(product.qty) },
                    { label: "Sales", right: true, value: (product) => formatCurrency(product.revenue) },
                  ]}
                />
              )}
              {section === "time" && (
                <DataTable
                  rowKey={(point) => point.key}
                  rows={report.trend.points.filter((point) => !point.ahead)}
                  empty="These days haven't come yet."
                  columns={[
                    { label: STEP_COLUMNS[by], value: (point) => pointLabel(point, by) },
                    { label: "Rooms", right: true, value: (point) => formatCurrency(point.roomRevenue) },
                    { label: "Food, drinks and other", right: true, value: (point) => formatCurrency(point.otherRevenue) },
                    { label: "Total", right: true, value: (point) => <span className="font-semibold text-gray-900">{formatCurrency(sales(point))}</span> },
                    { label: beforeLabel(report), right: true, value: (point) => formatCurrency(sales(point.before)) },
                    ...(by === "hour" ? [] : [{ label: "Room nights", right: true, value: (point) => formatNumber(point.nights) }]),
                  ]}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
