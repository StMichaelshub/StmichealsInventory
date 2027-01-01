/**
 * The business in figures, for the AI: worked out here from St Michael's own records, the same way
 * the app's reports work them out, and never left to the AI to calculate.
 *
 * Only totals and product names leave this file. Customers, guests and staff are never named, and no
 * phone number or email is included.
 *
 * Each part of the figures belongs to a section, and a person's AI sees only the sections their
 * permissions already show them in the app (lib/ai/sections).
 *
 * `site` ({ _id, name, isMain, isHotel } from lib/ai/siteStock) limits figures to one location;
 * without it they cover the whole business.
 */
import Product from "@/models/Product";
import Transaction from "@/models/Transactions";
import Expense from "@/models/Expense";
import PurchaseOrder from "@/models/PurchaseOrder";
import { Category } from "@/models/Category";
import { getAllocatedLineItems } from "@/lib/sales-report-utils";
import { BAKERY_SALES_CHANNEL, getLagosDayRange } from "@/lib/bakery";
import { buildBakeryReport } from "@/lib/bakeryReport";
import { buildHotelReport } from "@/lib/hotelReport";
import { getTodayDateKey } from "@/lib/dateFilter";
import { daysBetween, getPeriodDays, PERIOD_LABELS, previousDays } from "@/lib/periods";
import { SECTIONS } from "@/lib/ai/sections";
import { atSite, loadSiteStock } from "@/lib/ai/siteStock";

const round = (value) => Math.round(Number(value) || 0);
const round1 = (value) => Math.round((Number(value) || 0) * 10) / 10;
const change = (now, before) => (before > 0 ? round1(((now - before) / before) * 100) : now > 0 ? null : 0);
const DAY_MS = 86400000;


/** Days without a sale before a product with stock counts as not selling. Longer for goods that keep. */
export const NOT_SELLING_DAYS = 60;
export const LONG_LIFE_NOT_SELLING_DAYS = 90;
const LONG_LIFE_CATEGORY = /home|kitchen|furniture|bed|electr|cloth|fashion|toy|gift|station|tool/i;

/** Restock plan assumptions: days to delivery, a cushion, and how many days an order should last. */
export const LEAD_DAYS = 5;
export const SAFETY_DAYS = 3;
export const COVER_DAYS = 14;
const SALES_WINDOW_DAYS = 30;

const rangeOf = ({ from, to }) => ({ $gte: getLagosDayRange(from).start, $lte: getLagosDayRange(to).end });

/* ─── Sales ─────────────────────────────────────────────────────────── */

async function salesFigures(days, site) {
  const before = previousDays(days);
  const here = site ? atSite(site, { withOnline: true }) : {};
  // Held till sales are left out on purpose: the owner doesn't want the AI writing about them
  const [sales, earlier, refunds] = await Promise.all([
    Transaction.find({ createdAt: rangeOf(days), status: "completed", subStatus: { $ne: "void" }, ...here })
      .select("total location items salesChannel")
      .lean(),
    Transaction.aggregate([
      { $match: { createdAt: rangeOf(before), status: "completed", subStatus: { $ne: "void" }, ...here } },
      { $group: { _id: null, total: { $sum: "$total" }, count: { $sum: 1 } } },
    ]),
    // Counted on the day of the refund, as the accounts count it, not the day of the sale
    Transaction.aggregate([
      { $match: { status: "refunded", $and: [{ $or: [{ refundedAt: rangeOf(days) }, { refundedAt: null, createdAt: rangeOf(days) }] }, here] } },
      { $group: { _id: null, total: { $sum: "$total" }, count: { $sum: 1 } } },
    ]),
  ]);

  // Cost of what was sold: the cost on the sale line, else the product's cost now (as the books do)
  const productIds = [...new Set(sales.flatMap((sale) => (sale.items || []).map((item) => String(item.productId || ""))).filter(Boolean))];
  const products = productIds.length ? await Product.find({ _id: { $in: productIds } }).select("costPrice").lean() : [];
  const costOf = new Map(products.map((product) => [String(product._id), Number(product.costPrice) || 0]));

  let total = 0;
  let cost = 0;
  const byLocation = new Map();
  const byProduct = new Map();
  let bakeryBatches = 0;
  // The query already keeps only completed sales that weren't voided
  for (const sale of sales) {
    total += Number(sale.total) || 0;
    const where = sale.location || "Online";
    byLocation.set(where, (byLocation.get(where) || 0) + (Number(sale.total) || 0));
    if (sale.salesChannel === BAKERY_SALES_CHANNEL) bakeryBatches += Number(sale.total) || 0;
    for (const { item, quantity, netLineTotal } of getAllocatedLineItems(sale)) {
      const id = String(item.productId || "");
      const unitCost = Number(item.costPrice) > 0 ? Number(item.costPrice) : costOf.get(id) || 0;
      cost += quantity * unitCost;
      const key = id || String(item.name || "");
      const row = byProduct.get(key) || { name: item.name || "Item", units: 0, sales: 0 };
      row.units += quantity;
      row.sales += netLineTotal;
      byProduct.set(key, row);
    }
  }

  const count = sales.length;
  const previous = earlier[0] || { total: 0, count: 0 };
  return {
    sales: round(total),
    transactions: count,
    averageSale: count ? round(total / count) : 0,
    comparedWithThePeriodBefore: {
      sales: round(previous.total),
      transactions: previous.count,
      salesChangePercent: change(total, previous.total),
    },
    grossProfit: round(total - cost),
    grossMarginPercent: total > 0 ? round1(((total - cost) / total) * 100) : null,
    ...(site ? {} : { byLocation: [...byLocation].map(([location, amount]) => ({ location, sales: round(amount) })).sort((a, b) => b.sales - a.sales) }),
    bakeryBatchSalesAtCost: round(bakeryBatches),
    topProducts: [...byProduct.values()]
      .sort((a, b) => b.sales - a.sales)
      .slice(0, 10)
      .map((row) => ({ name: row.name, unitsSold: round1(row.units), sales: round(row.sales) })),
    refunds: { amount: round(refunds[0]?.total), count: refunds[0]?.count || 0 },
  };
}

/* ─── Expenses, credit, vendors ─────────────────────────────────────── */

async function expenseFigures(days, site) {
  const range = rangeOf(days);
  const inPeriod = { $or: [{ expenseDate: range }, { expenseDate: null, createdAt: range }] };
  const [expenses, noSite] = await Promise.all([
    Expense.find(site ? { $and: [inPeriod, atSite(site, { name: "locationName" })] } : inPeriod)
      .select("amount categoryName locationName")
      .lean(),
    site
      ? Expense.aggregate([{ $match: { ...inPeriod, locationId: null, locationName: { $in: [null, ""] } } }, { $group: { _id: null, total: { $sum: "$amount" } } }])
      : [],
  ]);
  const byCategory = new Map();
  const byLocation = new Map();
  for (const expense of expenses) {
    const amount = Number(expense.amount) || 0;
    byCategory.set(expense.categoryName || "General", (byCategory.get(expense.categoryName || "General") || 0) + amount);
    byLocation.set(expense.locationName || "Not given", (byLocation.get(expense.locationName || "Not given") || 0) + amount);
  }
  const sorted = (map) => [...map].map(([name, amount]) => ({ name, amount: round(amount) })).sort((a, b) => b.amount - a.amount);
  return {
    total: round(expenses.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0)),
    count: expenses.length,
    biggestCategories: sorted(byCategory).slice(0, 6),
    ...(site ? {} : { byLocation: sorted(byLocation) }),
    // Not this site's for certain, so never silently left out
    ...(noSite[0]?.total > 0 ? { recordedWithoutASiteSoNotCounted: round(noSite[0].total) } : {}),
  };
}

async function creditFigures(days, site) {
  const here = site ? atSite(site, { withOnline: true }) : {};
  const [open, made] = await Promise.all([
    Transaction.aggregate([
      { $match: { status: "credit", subStatus: { $ne: "void" }, creditStatus: { $nin: ["paid", "written_off"] }, ...here } },
      {
        $group: {
          _id: null,
          owed: { $sum: { $ifNull: ["$creditBalance", 0] } },
          sales: { $sum: 1 },
          overdue: { $sum: { $cond: [{ $eq: ["$creditStatus", "overdue"] }, 1, 0] } },
          customers: { $addToSet: { $ifNull: ["$creditCustomerId", "$creditCustomerName"] } },
        },
      },
    ]),
    Transaction.aggregate([
      { $match: { status: "credit", subStatus: { $ne: "void" }, createdAt: rangeOf(days), ...here } },
      { $group: { _id: null, total: { $sum: { $ifNull: ["$creditOriginalTotal", "$total"] } }, count: { $sum: 1 } } },
    ]),
  ]);
  const row = open[0] || {};
  return {
    customersOweNow: round(row.owed),
    openCreditSales: row.sales || 0,
    overdueCreditSales: row.overdue || 0,
    customersWithCredit: (row.customers || []).filter(Boolean).length,
    creditSalesMadeInPeriod: { amount: round(made[0]?.total), count: made[0]?.count || 0 },
  };
}

async function vendorFigures(days, site) {
  const here = site ? atSite(site) : {};
  const [period, unpaid] = await Promise.all([
    PurchaseOrder.aggregate([
      { $match: { date: rangeOf(days), ...here } },
      { $group: { _id: null, total: { $sum: "$grandTotal" }, paid: { $sum: "$paymentMade" }, count: { $sum: 1 } } },
    ]),
    PurchaseOrder.aggregate([
      { $match: { status: { $ne: "Paid" }, ...here } },
      { $group: { _id: null, owed: { $sum: { $subtract: ["$grandTotal", { $ifNull: ["$paymentMade", 0] }] } }, count: { $sum: 1 } } },
    ]),
  ]);
  return {
    orderedInPeriod: { amount: round(period[0]?.total), paid: round(period[0]?.paid), orders: period[0]?.count || 0 },
    stillOwedToVendorsNow: { amount: round(Math.max(0, unpaid[0]?.owed || 0)), orders: unpaid[0]?.count || 0 },
  };
}

/* ─── Stock ─────────────────────────────────────────────────────────── */

/** Where the stock is and how it sells there, once for everything that needs it. */
export const loadStock = () => loadSiteStock({ salesDays: SALES_WINDOW_DAYS, lookBackDays: LONG_LIFE_NOT_SELLING_DAYS });

/**
 * What to order, worked out at each location from its own stock and its own sales over the last 30
 * days: enough to see out the delivery and two weeks after it, never below its minimum. What another
 * location has to spare is moved before anything is bought. Bread is baked here, not ordered.
 */
export async function buildRestockPlan({ site, stock } = {}) {
  const here = stock || (await loadStock());
  const lines = [];
  for (const product of here.products) {
    const minStock = Number(product.minStock) || 0;
    const maxStock = Number(product.maxStock) || 0;
    const places = here.sitesOf(product).map((siteId) => {
      const inStock = here.stockAt(product, siteId);
      const perDay = here.soldAt(product, siteId).units / SALES_WINDOW_DAYS;
      let target = Math.max(perDay * (LEAD_DAYS + COVER_DAYS), minStock);
      if (maxStock > 0) target = Math.min(target, maxStock);
      return { siteId, inStock, perDay, need: Math.max(0, Math.ceil(target - inStock)), spare: Math.max(0, Math.floor(inStock - target)) };
    });
    for (const place of places) {
      if (site && place.siteId !== String(site._id)) continue;
      const { inStock, perDay, need } = place;
      const daysLeft = perDay > 0 ? inStock / perDay : null;
      let urgency = null;
      if (perDay > 0) {
        if (inStock <= 0 || daysLeft < SAFETY_DAYS) urgency = "critical";
        else if (daysLeft < LEAD_DAYS + SAFETY_DAYS) urgency = "high";
        else if (minStock > 0 && inStock <= minStock) urgency = "medium";
      }
      const from = places.filter((other) => other !== place && other.spare > 0).sort((a, b) => b.spare - a.spare)[0];
      const move = need > 0 && urgency && from ? { from: here.siteName(from.siteId), quantity: Math.min(need, from.spare) } : null;
      const order = need - (move?.quantity || 0);
      lines.push({
        productId: String(product._id),
        location: here.siteName(place.siteId),
        product: product.name,
        inStock: round1(inStock),
        ...(here.isEstimate(product) ? { stockSplitIsEstimated: true } : {}),
        sellsPerDay: round1(perDay),
        daysLeft: daysLeft === null ? null : Math.floor(daysLeft),
        ...(move ? { move } : {}),
        order,
        cost: round(order * (Number(product.costPrice) || 0)),
        urgency,
        lowButNotSelling: perDay === 0 && minStock > 0 && inStock <= minStock,
      });
    }
  }
  const needed = (line) => line.order > 0 || line.move;
  const soonestOut = (a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0) || b.sellsPerDay - a.sellsPerDay;
  const urgent = lines.filter((line) => ["critical", "high"].includes(line.urgency) && needed(line)).sort(soonestOut).slice(0, 25);
  const atMinimum = lines.filter((line) => line.urgency === "medium" && needed(line)).sort(soonestOut).slice(0, 25);
  const lowButNotSelling = lines.filter((line) => line.lowButNotSelling).slice(0, 15).map(({ productId, location, product, inStock }) => ({ productId, location, product, inStock }));
  const totalCost = [...urgent, ...atMinimum].reduce((sum, line) => sum + line.cost, 0);
  const hasCritical = urgent.some((line) => line.urgency === "critical");
  const strip = ({ lowButNotSelling: _unused, ...line }) => line;
  return {
    urgent: urgent.map(strip),
    atMinimum: atMinimum.map(strip),
    lowButNotSelling,
    totalCost,
    priority: hasCritical ? "critical" : urgent.length ? "high" : atMinimum.length ? "medium" : "low",
    assumptions: { salesWindowDays: SALES_WINDOW_DAYS, leadDays: LEAD_DAYS, safetyDays: SAFETY_DAYS, coverDays: COVER_DAYS },
  };
}

/**
 * Products with stock that haven't sold in their window (longer for goods that keep), most money
 * first. At one location: its own stock and sales, saying so when the product still sells elsewhere.
 */
export async function findNotSelling({ site, stock } = {}) {
  const [here, categories] = await Promise.all([stock || loadStock(), Category.find({}).select("name").lean()]);
  const longLife = new Set(categories.filter((category) => LONG_LIFE_CATEGORY.test(category.name || "")).map((category) => String(category._id)));
  const now = Date.now();
  const latest = (product, siteIds) => siteIds.reduce((last, id) => {
    const sold = here.soldAt(product, id).lastSold;
    return sold && (!last || sold > last) ? sold : last;
  }, null);
  const rows = [];
  for (const product of here.products) {
    const places = here.sitesOf(product);
    const ids = site ? places.filter((id) => id === String(site._id)) : places;
    const inStock = ids.reduce((sum, id) => sum + here.stockAt(product, id), 0);
    if (!(inStock > 0)) continue;
    const windowDays = longLife.has(String(product.category || "")) ? LONG_LIFE_NOT_SELLING_DAYS : NOT_SELLING_DAYS;
    const within = (date) => date && now - new Date(date).getTime() < windowDays * DAY_MS;
    // A product newer than its window hasn't had the chance
    if (within(product.createdAt)) continue;
    const last = latest(product, ids);
    if (within(last)) continue;
    const sellsAt = places.filter((id) => !ids.includes(id) && within(here.soldAt(product, id).lastSold)).map(here.siteName);
    rows.push({
      productId: String(product._id),
      name: product.name,
      inStock: round1(inStock),
      moneyTiedUp: round(inStock * (Number(product.costPrice) || 0)),
      daysWithoutSale: last ? Math.floor((now - new Date(last).getTime()) / DAY_MS) : `more than ${LONG_LIFE_NOT_SELLING_DAYS}`,
      ...(sellsAt.length ? { stillSellsAt: sellsAt } : {}),
      window: windowDays,
    });
  }
  rows.sort((a, b) => b.moneyTiedUp - a.moneyTiedUp);
  return { count: rows.length, moneyTiedUp: rows.reduce((sum, row) => sum + row.moneyTiedUp, 0), products: rows.slice(0, 20) };
}

async function stockFigures(site) {
  const stock = await loadStock();
  const [restock, notSelling] = await Promise.all([buildRestockPlan({ site, stock }), findNotSelling({ site, stock })]);
  // At one location its own share of each product; for the whole business each product once
  const own = stock.products
    .filter((product) => !site || stock.sitesOf(product).includes(String(site._id)))
    .map((product) => ({ product, inStock: site ? stock.stockAt(product, site._id) : Math.max(0, Number(product.quantity) || 0) }));
  const value = (each) => round(own.reduce((sum, { product, inStock }) => sum + inStock * each(product), 0));
  return {
    stockValueAtCost: value((product) => Number(product.costPrice) || 0),
    stockValueAtSalePrice: site
      ? value((product) => stock.priceAt(product, site._id))
      : round(own.reduce((sum, { product }) => sum + stock.sitesOf(product).reduce((all, id) => all + stock.stockAt(product, id) * stock.priceAt(product, id), 0), 0)),
    productsTracked: own.length,
    outOfStock: own.filter(({ inStock }) => !(inStock > 0)).length,
    atOrBelowMinimum: own.filter(({ product, inStock }) => Number(product.minStock) > 0 && inStock <= Number(product.minStock)).length,
    restockNow: restock.urgent.slice(0, 10).map(({ productId, urgency, ...line }) => line),
    restockAtMinimum: restock.atMinimum.slice(0, 6).map(({ productId, urgency, ...line }) => line),
    costToOrderAll: restock.totalCost,
    notSelling: {
      count: notSelling.count,
      moneyTiedUp: notSelling.moneyTiedUp,
      examples: notSelling.products.slice(0, 6).map(({ productId, window, ...row }) => row),
      rule: `no sale in ${NOT_SELLING_DAYS} days (${LONG_LIFE_NOT_SELLING_DAYS} for home, kitchen and other goods that keep)`,
    },
  };
}

/* ─── Bakery and hotel, from their own reports ──────────────────────── */

async function bakeryFigures(days) {
  const report = await buildBakeryReport(days);
  const t = report.totals;
  return {
    bakedAtCost: t.bakedValue,
    bakedItems: t.bakedQty,
    bakingBatches: t.bakingBatches,
    soldInBatchesAtCost: t.soldValue,
    soldInBatchesItems: t.soldQty,
    cameBackItems: t.returnedQty,
    returnRatePercent: t.returnRate,
    soldOnTillsAtSalePrice: t.tillRevenue,
    soldOnTillsItems: t.tillQty,
    sellThroughPercent: t.sellThrough,
    approvedLossesAtCost: t.lossValue,
    lossesWaitingForApproval: t.pendingLossCount,
    batchesStillOutNow: { count: t.outstandingCount, valueAtCost: t.outstandingValue },
    byProduct: report.products.slice(0, 8).map((row) => ({
      name: row.name,
      baked: row.baked,
      soldInBatches: row.sold,
      cameBack: row.returned,
      returnRatePercent: row.returnRate,
      soldOnTills: row.tillQty,
      lost: row.lost,
    })),
  };
}

async function hotelFigures(days) {
  const report = await buildHotelReport(days);
  const t = report.totals;
  return {
    hotelSales: t.revenue,
    roomSales: t.roomRevenue,
    foodDrinksAndOtherSales: t.otherRevenue,
    roomNightsSold: t.nights,
    roomNightsAvailable: t.roomNightsAvailable,
    occupancyPercent: t.occupancy,
    averageRoomRateANight: t.averageRate,
    newReservations: { stays: t.stays, tables: t.tables },
    rooms: report.rooms.slice(0, 15).map((room) => ({ room: room.name, ...(room.isFlat ? { wholeFlat: true } : {}), priceANight: room.rate, nights: room.nights, sales: room.revenue })),
    topFoodAndDrinks: report.products.slice(0, 6).map((product) => ({ name: product.name, sold: product.qty, sales: product.revenue })),
    roomsNow: {
      rooms: report.now.rooms,
      free: report.now.available,
      occupied: report.now.occupied,
      heldForAGuest: report.now.reserved,
      pastCheckOutTime: report.now.overdue,
      arrivingToday: report.now.arrivals.length,
      leavingToday: report.now.departures.length,
      requestsWaitingForAnAnswer: report.now.requests,
    },
  };
}

/* ─── Putting it together ───────────────────────────────────────────── */

const quietly = (promise) => promise.catch((error) => ({ unavailable: error.message }));

/**
 * The figures for a set of days, only for the sections given.
 * days: { from, to } Lagos date keys. site: only that location's; the bakery belongs to the main
 * one and rooms to the Hotel.
 */
export async function buildFigures(days, sections = new Set(SECTIONS), site = null) {
  const wants = (section) => sections.has(section) && (!site || ((section !== "bakery" || site.isMain) && (section !== "hotel" || site.isHotel)));
  const [sales, expenses, credit, vendors, stock, bakery, hotel] = await Promise.all([
    wants("sales") ? quietly(salesFigures(days, site)) : null,
    wants("expenses") ? quietly(expenseFigures(days, site)) : null,
    wants("credit") ? quietly(creditFigures(days, site)) : null,
    wants("vendors") ? quietly(vendorFigures(days, site)) : null,
    wants("stock") ? quietly(stockFigures(site)) : null,
    wants("bakery") ? quietly(bakeryFigures(days)) : null,
    wants("hotel") ? quietly(hotelFigures(days)) : null,
  ]);
  const figures = {
    ...(site ? { location: site.name } : {}),
    days: `${days.from} to ${days.to}`,
    numberOfDays: daysBetween(days.from, days.to) + 1,
    ...(sales ? { sales } : {}),
    ...(expenses ? { expenses } : {}),
    ...(sales && expenses && !sales.unavailable && !expenses.unavailable
      ? { profitAfterExpenses: round(sales.grossProfit - expenses.total) }
      : {}),
    ...(credit ? { credit } : {}),
    ...(vendors ? { vendors } : {}),
    ...(stock ? { stock } : {}),
    ...(bakery ? { bakery } : {}),
    ...(hotel ? { hotel } : {}),
  };
  return figures;
}

/** The figures for a named period (lib/periods), with its label. */
export async function buildPeriodFigures(period, sections) {
  const days = getPeriodDays(period) || getPeriodDays("today");
  return { period, label: PERIOD_LABELS[period] || period, ...(await buildFigures(days, sections)), _days: days };
}

/** What the chat answers from: today and this month, for the sections the person may see. */
export async function buildAssistantContext(sections) {
  const today = getTodayDateKey();
  const [todaySoFar, thisMonth] = await Promise.all([
    buildFigures({ from: today, to: today }, new Set([...sections].filter((section) => !["stock"].includes(section)))),
    buildFigures({ from: `${today.slice(0, 8)}01`, to: today }, sections),
  ]);
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
  return {
    date: `${today} (${weekday}), Lagos`,
    currency: "Nigerian Naira (₦)",
    youCanSee: [...sections],
    youCannotSee: SECTIONS.filter((section) => !sections.has(section)),
    todaySoFar,
    thisMonthSoFar: thisMonth,
  };
}
