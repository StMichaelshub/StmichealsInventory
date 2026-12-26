/**
 * "View more" under the AI summary: the products and other figures it was written from. Everything
 * here is worked out by the app, and only the parts the person may see are sent.
 */
import Link from "next/link";
import { formatCurrency } from "@/lib/format";

const count = (value) => Number(value || 0).toLocaleString("en-NG", { maximumFractionDigits: 1 });
const usable = (section) => (section && !section.unavailable ? section : null);

/**
 * One small table. columns: [{ label, value(row), hint(row)?, right? }]; the first one is the name.
 * Nothing shows when there are no rows, unless `empty` says what that means.
 */
function Rows({ title, note, href, linkLabel = "See all", columns, rows = [], empty }) {
  if (!rows.length && !empty) return null;
  return (
    <section className="mb-4 break-inside-avoid overflow-hidden rounded-lg border border-gray-200 bg-white">
      <header className="flex items-baseline justify-between gap-3 border-b border-gray-200 bg-gray-50 px-3 py-2">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-gray-900">{title}</h4>
          {note && <p className="text-xs text-gray-500">{note}</p>}
        </div>
        {href && (
          <Link href={href} className="shrink-0 text-xs font-semibold text-sky-700 hover:underline">
            {linkLabel}
          </Link>
        )}
      </header>
      {rows.length === 0 ? (
        <p className="px-3 py-3 text-sm text-gray-500">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            {/* Without the app's solid table header, which is too heavy on tables this small */}
            <thead style={{ background: "none" }}>
              <tr className="border-b border-gray-200 text-gray-600">
                {columns.map((column, index) => (
                  <th key={column.label} scope="col" className={`!px-3 !py-1.5 align-bottom !text-xs !font-medium ${index ? "!text-right" : "text-left"}`}>
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {columns.map((column, index) => (
                    <td key={column.label} className={`px-3 py-1.5 align-top ${index ? "whitespace-nowrap text-right tabular-nums text-gray-700" : "text-gray-900"}`}>
                      {column.value(row)}
                      {column.hint?.(row) && <span className="block text-xs text-gray-500">{column.hint(row)}</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const money = (label, key) => ({ label, value: (row) => formatCurrency(row[key]) });
const number = (label, key) => ({ label, value: (row) => count(row[key]) });
const name = (label, key = "name", hint) => ({ label, value: (row) => row[key], hint });

/** What to do about a product that is running out: move some, order some, or both. */
const restockAction = (row) =>
  [row.move && `Move ${count(row.move.quantity)} from ${row.move.from}`, row.order > 0 && `Order ${count(row.order)}`].filter(Boolean).join(", ") || "None needed";

export default function SummaryDetails({ figures }) {
  const sales = usable(figures.sales);
  const stock = usable(figures.stock);
  const bakery = usable(figures.bakery);
  const hotel = usable(figures.hotel);
  const expenses = usable(figures.expenses);
  const credit = usable(figures.credit);
  const vendors = usable(figures.vendors);
  const running = stock ? [...stock.restockNow, ...stock.restockAtMinimum] : [];
  const slowAndLow = stock ? Math.max(0, stock.atOrBelowMinimum - running.length) : 0;

  const totals = [
    sales && { name: "Average sale", value: formatCurrency(sales.averageSale), hint: `${count(sales.transactions)} sales` },
    sales && { name: "Refunds", value: formatCurrency(sales.refunds.amount), hint: `${count(sales.refunds.count)} refunded` },
    credit && { name: "Customers owe now", value: formatCurrency(credit.customersOweNow), hint: `${count(credit.openCreditSales)} open credit sales, ${count(credit.overdueCreditSales)} overdue` },
    vendors && { name: "Owed to vendors now", value: formatCurrency(vendors.stillOwedToVendorsNow.amount), hint: `${count(vendors.stillOwedToVendorsNow.orders)} purchase orders not fully paid` },
    vendors && { name: "Ordered from vendors", value: formatCurrency(vendors.orderedInPeriod.amount), hint: `${count(vendors.orderedInPeriod.orders)} orders in this period` },
    stock && { name: "Stock on hand, at cost", value: formatCurrency(stock.stockValueAtCost), hint: `${count(stock.outOfStock)} of ${count(stock.productsTracked)} products out of stock` },
  ].filter(Boolean);

  return (
    <div className="-mb-4 gap-4 lg:columns-2">
      {sales && (
        <Rows
          title="Best-selling products"
          href="/reporting/sales-report/products"
          columns={[name("Product"), number("Sold", "unitsSold"), money("Sales", "sales")]}
          rows={sales.topProducts}
          empty="Nothing sold in this period."
        />
      )}
      {stock && (
        <Rows
          title="Running out"
          note={stock.costToOrderAll > 0 ? `About ${formatCurrency(stock.costToOrderAll)} to order everything needed` : ""}
          href="/stock/management"
          columns={[
            name("Product", "product", (row) => row.location),
            number("In stock", "inStock"),
            { label: "Lasts", value: (row) => (row.daysLeft === null ? "Not known" : `${count(row.daysLeft)} ${row.daysLeft === 1 ? "day" : "days"}`) },
            { label: "What to do", value: restockAction },
          ]}
          rows={running}
          empty={slowAndLow ? `Nothing that is selling is running out. ${count(slowAndLow)} other ${slowAndLow === 1 ? "product is" : "products are"} at the minimum or below, without recent sales.` : "Nothing is running out."}
        />
      )}
      {stock && (
        <Rows
          title="Not selling"
          note={stock.notSelling.count ? `${count(stock.notSelling.count)} products, ${formatCurrency(stock.notSelling.moneyTiedUp)} tied up` : ""}
          href="/stock/management"
          columns={[
            name("Product", "name", (row) => (row.stillSellsAt?.length ? `Still sells at ${row.stillSellsAt.join(", ")}` : "")),
            number("In stock", "inStock"),
            { label: "Last sale", value: (row) => (typeof row.daysWithoutSale === "number" ? `${count(row.daysWithoutSale)} days ago` : `${row.daysWithoutSale} days ago`) },
            money("Tied up", "moneyTiedUp"),
          ]}
          rows={stock.notSelling.examples}
          empty="Everything in stock has sold lately."
        />
      )}
      {hotel && (
        <Rows
          title="Hotel rooms"
          note={`${count(hotel.roomNightsSold)} of ${count(hotel.roomNightsAvailable)} room nights sold · ${hotel.roomsNow.free} of ${hotel.roomsNow.rooms} rooms free now`}
          href="/hotel/report"
          columns={[name("Room", "room"), number("Nights", "nights"), money("Sales", "sales")]}
          rows={hotel.rooms.filter((room) => room.nights > 0 || room.sales > 0)}
          empty="No room nights sold in this period."
        />
      )}
      {hotel && (
        <Rows title="Hotel food, drinks and other" href="/hotel/report" columns={[name("Product"), number("Sold", "sold"), money("Sales", "sales")]} rows={hotel.topFoodAndDrinks} />
      )}
      {bakery && (
        <Rows
          title="Bakery"
          note={bakery.batchesStillOutNow.count ? `${count(bakery.batchesStillOutNow.count)} batches still out, ${formatCurrency(bakery.batchesStillOutNow.valueAtCost)} at cost` : ""}
          href="/bakery"
          columns={[name("Bread"), number("Baked", "baked"), number("Sold in batches", "soldInBatches"), number("Sold on tills", "soldOnTills"), number("Came back", "cameBack")]}
          rows={bakery.byProduct}
        />
      )}
      {sales && <Rows title="Sales by location" href="/reporting/sales-report/locations" columns={[name("Location", "location"), money("Sales", "sales")]} rows={sales.byLocation} />}
      {expenses && (
        <Rows
          title="Expenses"
          note={`${formatCurrency(expenses.total)} in all`}
          href="/expenses/analysis"
          columns={[name("Category"), money("Amount", "amount")]}
          rows={expenses.biggestCategories}
          empty="No expenses recorded in this period."
        />
      )}
      <Rows title="Money and stock" columns={[name("Figure", "name", (row) => row.hint), { label: "Amount", value: (row) => row.value }]} rows={totals} />
    </div>
  );
}
