/**
 * Hotel → Hotel Report: room and other sales, occupancy and nights over a range of days, by day,
 * room and product. Data: GET /api/hotel/report.
 */
import { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import Loader from "@/components/Loader";
import { LoadError, PageHeader, PeriodBar, TakingsChart, Tile, callHotelApi, percent, plural, shiftDay, shortDay } from "@/components/hotel/shared";
import { getTodayDateKey } from "@/lib/dateFilter";
import { formatCurrency, formatNumber } from "@/lib/format";

const SECTIONS = [
  { key: "rooms", label: "By room" },
  { key: "products", label: "Food, drinks and other" },
  { key: "days", label: "By day" },
];

const csvCell = (value) => {
  const cell = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
};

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
    ...report.rooms.map((room) => [room.name, room.rate, room.nights, room.occupancy ?? "", room.revenue]),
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

/** columns: [{ label, value(row), right? }] */
function Table({ columns, rows, empty, rowKey }) {
  if (rows.length === 0) return <p className="px-4 py-8 text-center text-sm text-gray-500">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
          <tr>
            {columns.map((column) => (
              <th key={column.label} className={`px-4 py-3 ${column.right ? "text-right" : ""}`}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column, index) => (
                <td key={column.label} className={`px-4 py-3 ${column.right ? "text-right tabular-nums" : ""} ${index === 0 ? "font-medium text-gray-900" : "text-gray-700"}`}>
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

export default function HotelReportPage() {
  const today = getTodayDateKey();
  const [range, setRange] = useState({ key: "7", from: shiftDay(today, -6), to: today });
  const [section, setSection] = useState("rooms");
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(await callHotelApi(`/api/hotel/report?from=${range.from}&to=${range.to}`));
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

  const totals = report?.totals;
  return (
    <div className="page-container">
      <div className="page-content space-y-6">
        <PageHeader title="Hotel Report" subtitle="Sales at the Hotel, and how full the rooms are." />
        <PeriodBar value={range} onChange={setRange}>
          <button type="button" onClick={load} disabled={loading} className="btn-action-secondary inline-flex items-center gap-2">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          <button type="button" onClick={() => downloadCsv(report)} disabled={!report} className="btn-action-secondary inline-flex items-center gap-2">
            <Download className="h-4 w-4" /> Export CSV
          </button>
        </PeriodBar>

        {error ? (
          <LoadError message={error} onRetry={load} />
        ) : !report ? (
          <div className="content-card text-center">
            <Loader size="md" text="Loading the report..." />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
              <Tile label="Hotel sales" value={formatCurrency(totals.revenue)} hint="Rooms and everything else" />
              <Tile label="Rooms" value={formatCurrency(totals.roomRevenue)} hint={plural(totals.roomSales, "sale")} />
              <Tile label="Food, drinks and other" value={formatCurrency(totals.otherRevenue)} hint={plural(totals.otherSales, "sale")} />
              <Tile
                label="Rooms filled"
                value={percent(totals.occupancy)}
                hint={`${formatNumber(totals.nights)} of ${plural(totals.roomNightsAvailable, "room night")}`}
              />
              <Tile label="Average a night" value={formatCurrency(totals.averageRate)} hint="Room sales over nights" />
              <Tile
                label="New reservations"
                value={formatNumber(Object.values(totals.stays).reduce((sum, count) => sum + count, 0) + Object.values(totals.tables).reduce((sum, count) => sum + count, 0))}
                hint={`${formatNumber(totals.stays.cancelled + totals.tables.cancelled)} cancelled`}
              />
            </div>

            <div className="content-card">
              <h2 className="mb-3 text-base font-semibold text-gray-900">{report.from === report.to ? `Sales on ${shortDay(report.from)}` : "Sales by day"}</h2>
              {totals.revenue > 0 ? (
                <TakingsChart daily={report.daily} />
              ) : (
                <p className="py-10 text-center text-sm text-gray-500">
                  No hotel sales in these days. Sales show here when they are made on a till signed in at the {report.location.name}, or when a stay is marked
                  completed.
                </p>
              )}
            </div>

            <div className="content-card overflow-hidden !p-0">
              <div className="flex flex-wrap gap-2 border-b border-gray-200 px-4 py-3">
                {SECTIONS.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => setSection(entry.key)}
                    aria-pressed={section === entry.key}
                    className={`rounded-full px-3 py-1.5 text-sm font-semibold ${section === entry.key ? "bg-sky-700 text-white" : "bg-gray-100 text-gray-700 hover:bg-sky-50"}`}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
              {section === "rooms" && (
                <Table
                  rowKey={(room) => room.roomId}
                  rows={report.rooms}
                  empty="There are no rooms yet. Add them in Hotel Products."
                  columns={[
                    { label: "Room", value: (room) => room.name },
                    { label: "Price a night", right: true, value: (room) => formatCurrency(room.rate) },
                    { label: "Nights", right: true, value: (room) => formatNumber(room.nights) },
                    { label: "Filled", right: true, value: (room) => percent(room.occupancy) },
                    { label: "Sales", right: true, value: (room) => formatCurrency(room.revenue) },
                  ]}
                />
              )}
              {section === "products" && (
                <Table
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
              {section === "days" && (
                <Table
                  rowKey={(day) => day.dayKey}
                  rows={report.daily}
                  empty=""
                  columns={[
                    { label: "Day", value: (day) => shortDay(day.dayKey) },
                    { label: "Rooms", right: true, value: (day) => formatCurrency(day.roomRevenue) },
                    { label: "Food, drinks and other", right: true, value: (day) => formatCurrency(day.otherRevenue) },
                    { label: "Total", right: true, value: (day) => formatCurrency(day.roomRevenue + day.otherRevenue) },
                    { label: "Room nights", right: true, value: (day) => formatNumber(day.nights) },
                  ]}
                />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
