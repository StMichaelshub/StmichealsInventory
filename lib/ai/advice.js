/**
 * Advice for a manager to review: the business as a whole, what to restock, which products need
 * attention, the bakery, the hotel, and a product's price.
 *
 * Advice is for one location at a time (lib/ai/siteStock getSites): the Warehouse and the Hotel hold
 * their own stock, sell different things and are run separately. The bakery's is the Warehouse's.
 *
 * Every piece follows the same steps: work the figures out, check whether advice written from the
 * same figures is already saved, ask the AI only if not, and save what it says as "pending" for an
 * admin to approve or reject. Nothing in the business is changed by advice.
 *
 * Where the useful part is arithmetic (how much to order, how much to bake) it is worked out here and
 * the AI only explains it, so it stands even when no AI is available.
 */
import mongoose from "mongoose";
import AIRecommendation from "@/models/AIRecommendation";
import Product from "@/models/Product";
import Transaction from "@/models/Transactions";
import { buildFigures, buildRestockPlan, findNotSelling, loadStock } from "@/lib/ai/businessFacts";
import { adviceKindsAt, SECTIONS } from "@/lib/ai/sections";
import { atSite, getSites } from "@/lib/ai/siteStock";
import { buildBakeryReport } from "@/lib/bakeryReport";
import { buildHotelReport } from "@/lib/hotelReport";
import { generateAIText } from "@/lib/ai/provider";
import { asPercent, asPriority, asTexts, BUSINESS_RULES, fingerprint, isFresh } from "@/lib/ai/rules";
import { getTodayDateKey } from "@/lib/dateFilter";
import { shiftDay } from "@/lib/periods";
import { calculateMarginPercent } from "@/lib/pricing";

/** Advice is kept for two hours whatever changes, and for a day while its figures stay the same. */
const MIN_REFRESH_MS = 2 * 60 * 60 * 1000;
const PRIORITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
// Advice still to be looked at comes first, then what was approved and not yet done
const STATUS_RANK = { pending: 0, approved: 1, implemented: 2, rejected: 3 };
const round = (value) => Math.round(Number(value) || 0);
const lastDays = (days) => ({ from: shiftDay(getTodayDateKey(), -(days - 1)), to: getTodayDateKey() });
/** The Margin the product form and list show: profit after the product's tax, as a share of its cost. */
const marginOf = (cost, price, taxRate) => (Number(cost) > 0 ? Math.round(calculateMarginPercent(cost, price, Number(taxRate) || 0, true) * 10) / 10 : null);

/** Told to the AI with every location's advice, so it doesn't stray to the other one. */
const about = (site) => `This is about ${site.name} only: every figure below is ${site.name}'s own. Don't give advice about another location, except to move stock where the figures say so.`;

const respondWith = (shape) => `Respond with JSON only:\n${shape}`;

/**
 * The shared steps. `build` returns { figures, calculated? }; `prompt` the question for the AI;
 * `format(aiData, built)` the saved fields { title, summary, priority, confidence, data }.
 * `fallback(built, error)` may return the same fields when there is no AI.
 */
async function produce({ type, site = null, entityId = null, entityName = "", build, prompt, format, fallback, regenerate }) {
  const built = await build();
  const hash = fingerprint(built.figures);
  const filter = { recommendationType: type, entityId: entityId ? new mongoose.Types.ObjectId(String(entityId)) : null, locationId: site?._id || null };
  const saved = await AIRecommendation.findOne(site ? { entityId: null, ...savedFor(site, [type]) } : filter).sort({ generatedAt: -1 }).lean();
  if (!regenerate && saved && saved.status !== "rejected" && isFresh(saved, hash, MIN_REFRESH_MS)) {
    return { recommendation: saved, cached: true };
  }

  const result = await generateAIText(prompt(built), { json: true });
  let fields;
  if (result.success) fields = format(result.data || {}, built);
  else if (fallback) {
    const worked = fallback(built);
    fields = { ...worked, data: { ...worked.data, aiUnavailable: result.error } };
  }
  else return { recommendation: saved || null, cached: Boolean(saved), error: result.error };

  // A decided one stays on record; waiting advice is replaced by the new
  const doc = {
    ...filter,
    locationName: site?.name || "",
    entityName,
    hash,
    title: fields.title || "",
    summary: fields.summary || "",
    priority: asPriority(fields.priority),
    confidence: asPercent(fields.confidence),
    data: fields.data || {},
    status: "pending",
    decidedBy: "",
    decidedAt: null,
    rejectedReason: "",
    implementedAt: null,
    provider: result.meta?.provider || "",
    model: result.success ? result.meta?.model || "" : "worked out",
    generatedAt: new Date(),
  };
  const recommendation =
    saved && saved.status === "pending"
      ? await AIRecommendation.findByIdAndUpdate(saved._id, { $set: doc }, { new: true }).lean()
      : (await AIRecommendation.create(doc)).toObject();
  return { recommendation, cached: false, ...(result.success ? {} : { error: result.error }) };
}

/* ─── The business ──────────────────────────────────────────────────── */

const businessAdvice = (site, regenerate) =>
  produce({
    type: "business",
    site,
    entityName: site.name,
    regenerate,
    build: async () => ({ figures: await buildFigures(lastDays(30), new Set(SECTIONS), site) }),
    prompt: ({ figures }) => `You are a senior business adviser to the owner of St Michael's Hub.
From the last 30 days of figures below, give the few actions that would make the most difference at ${site.name}.
${about(site)}

${BUSINESS_RULES}

${respondWith(`{
  "summary": "2-3 sentences: where ${site.name} stands and the main thing to do",
  "actions": [{"title": "short action", "detail": "what to do and why, naming products", "area": "sales|stock|bakery|hotel|expenses|credit|vendors", "priority": "critical|high|medium|low", "effort": "easy|moderate|hard"}],
  "risks": ["up to 4"],
  "priority": "critical|high|medium|low",
  "confidence": 0-100
}`)}

FIGURES:
${JSON.stringify(figures)}`,
    format: (ai) => ({
      title: "Where to focus",
      summary: String(ai.summary || "").trim(),
      priority: ai.priority,
      confidence: ai.confidence,
      data: {
        actions: (Array.isArray(ai.actions) ? ai.actions : []).slice(0, 8).map((action) => ({
          title: String(action?.title || "").trim(),
          detail: String(action?.detail || "").trim(),
          area: String(action?.area || "").trim(),
          priority: asPriority(action?.priority),
          effort: String(action?.effort || "").trim(),
        })),
        risks: asTexts(ai.risks, 4),
      },
    }),
  });

/* ─── Restock ───────────────────────────────────────────────────────── */

function planSummary(plan) {
  if (!plan.urgent.length && !plan.atMinimum.length) return "No product is close to running out at the rate it sells.";
  const critical = plan.urgent.filter((line) => line.urgency === "critical");
  const parts = [];
  if (critical.length) parts.push(`${critical.length} product${critical.length === 1 ? " is" : "s are"} out or will be within days (${critical.slice(0, 3).map((line) => line.product).join(", ")})`);
  if (plan.urgent.length > critical.length) parts.push(`${plan.urgent.length - critical.length} more will run out before a delivery would arrive`);
  if (plan.atMinimum.length) parts.push(`${plan.atMinimum.length} ${plan.atMinimum.length === 1 ? "is at its" : "are at their"} minimum`);
  const moves = [...plan.urgent, ...plan.atMinimum].filter((line) => line.move);
  const from = [...new Set(moves.map((line) => line.move.from))].join(" and ");
  return [
    `${parts.join("; ")}.`,
    moves.length ? `${moves.length} can be moved from ${from}, which has some to spare.` : "",
    plan.totalCost > 0 ? `Ordering ${moves.length ? "the rest" : "all of it"} comes to about ₦${round(plan.totalCost).toLocaleString("en-NG")}.` : "",
  ].filter(Boolean).join(" ");
}

const restockAdvice = (site, regenerate) =>
  produce({
    type: "restock",
    site,
    entityName: `Restock plan, ${site.name}`,
    regenerate,
    build: async () => {
      const plan = await buildRestockPlan({ site });
      const lines = (list) => list.map(({ productId, location, ...line }) => line);
      return { plan, figures: { urgent: lines(plan.urgent), atMinimum: lines(plan.atMinimum), lowButNotSelling: lines(plan.lowButNotSelling), totalCost: plan.totalCost, assumptions: plan.assumptions } };
    },
    prompt: ({ figures }) => `You are a stock controller for St Michael's Hub. Below is a restock plan for ${site.name}, already worked out from its own stock and what each product sells there. Do not change any number.
${about(site)}

${BUSINESS_RULES}

${respondWith(`{"summary": "2-3 sentences for the owner: what is urgent, what it costs, what to order first", "notes": [{"product": "name", "note": "up to 6 short notes worth a second look"}], "confidence": 0-100}`)}

RESTOCK PLAN:
${JSON.stringify(figures)}`,
    format: (ai, { plan }) => ({
      title: "What to restock",
      summary: String(ai.summary || "").trim() || planSummary(plan),
      priority: plan.priority,
      confidence: ai.confidence,
      data: { ...plan, notes: (Array.isArray(ai.notes) ? ai.notes : []).slice(0, 6).map((note) => ({ product: String(note?.product || ""), note: String(note?.note || "") })) },
    }),
    fallback: ({ plan }) => ({ title: "What to restock", summary: planSummary(plan), priority: plan.priority, confidence: 70, data: { ...plan, notes: [] } }),
  });

/* ─── Products ──────────────────────────────────────────────────────── */

async function productFigures(site) {
  const now = Date.now();
  const since = (days) => new Date(now - days * 86400000);
  const units = { $ifNull: ["$items.qty", "$items.quantity"] };
  const value = { $ifNull: ["$items.netTotal", { $multiply: [{ $ifNull: ["$items.salePriceIncTax", "$items.price"] }, units] }] };
  const stock = await loadStock();
  const [sales, notSelling] = await Promise.all([
    Transaction.aggregate([
      { $match: { status: { $in: ["completed", "credit"] }, subStatus: { $ne: "void" }, createdAt: { $gte: since(60) }, ...atSite(site, { withOnline: true }) } },
      { $unwind: "$items" },
      { $match: { "items.productId": { $ne: null }, "items.productType": { $ne: "room" } } },
      {
        $group: {
          _id: "$items.productId",
          last30: { $sum: { $cond: [{ $gte: ["$createdAt", since(30)] }, units, 0] } },
          before: { $sum: { $cond: [{ $lt: ["$createdAt", since(30)] }, units, 0] } },
          sales30: { $sum: { $cond: [{ $gte: ["$createdAt", since(30)] }, value, 0] } },
        },
      },
      { $sort: { sales30: -1 } },
      { $limit: 30 },
    ]),
    findNotSelling({ site, stock }),
  ]);
  const ids = [...sales.map((row) => row._id), ...notSelling.products.slice(0, 10).map((row) => row.productId)];
  const products = await Product.find({ _id: { $in: ids }, productType: { $ne: "room" } }).select("name quantity costPrice salePriceIncTax hotelPrice taxRate locations").lean();
  const tracked = new Map(stock.products.map((product) => [String(product._id), product]));
  const slow = new Map(notSelling.products.map((row) => [row.productId, row]));
  const byId = new Map(sales.map((row) => [String(row._id), row]));
  const dead = new Set(notSelling.products.slice(0, 10).map((row) => row.productId));
  return products.map((product) => {
    const id = String(product._id);
    const row = byId.get(id) || { last30: 0, before: 0, sales30: 0 };
    const price = stock.priceAt(product, site._id);
    return {
      name: product.name,
      // Bread and units sold from a pack aren't divided between locations: left out when at both
      ...(tracked.has(id)
        ? { inStock: Math.round(stock.stockAt(tracked.get(id), site._id) * 10) / 10 }
        : (product.locations || []).length <= 1 ? { inStock: Number(product.quantity) || 0 } : {}),
      cost: product.costPrice || 0,
      price,
      marginPercent: marginOf(product.costPrice, price, product.taxRate),
      soldLast30Days: row.last30,
      soldThe30DaysBefore: row.before,
      salesLast30Days: round(row.sales30),
      notSelling: dead.has(id),
      ...(slow.get(id)?.stillSellsAt ? { stillSellsAt: slow.get(id).stillSellsAt } : {}),
    };
  });
}

const productAdvice = (site, regenerate) =>
  produce({
    type: "products",
    site,
    entityName: `Products, ${site.name}`,
    regenerate,
    build: async () => ({ figures: { products: await productFigures(site) } }),
    prompt: ({ figures }) => `You are a product analyst for St Michael's Hub. Sort these products, as they sell at ${site.name}, into groups and say what to do with the ones that need it.
${about(site)}

${BUSINESS_RULES}

GROUPS: Star (sells well with a good margin), Growing, Steady, Slowing (sells less than the 30 days before), Not selling (notSelling is true), Promote (good but needs a push), Review price (low margin), Stop stocking (no sales and money tied up).
stillSellsAt: not selling here but still selling at that location, so moving it there may be better than a price cut.
marginPercent is the Margin the product list shows: the profit after tax as a percentage of cost.

${respondWith(`{"summary": "2 sentences", "products": [{"name": "as given", "group": "one of the groups", "action": "short and specific"}], "priority": "high|medium|low", "confidence": 0-100}`)}

PRODUCTS:
${JSON.stringify(figures)}`,
    format: (ai) => ({
      title: "Products that need attention",
      summary: String(ai.summary || "").trim(),
      priority: ai.priority,
      confidence: ai.confidence,
      data: {
        products: (Array.isArray(ai.products) ? ai.products : []).slice(0, 20).map((row) => ({ name: String(row?.name || ""), group: String(row?.group || ""), action: String(row?.action || "") })),
      },
    }),
  });

/* ─── Bakery ────────────────────────────────────────────────────────── */

/**
 * How much of each bread to bake a day: what sold over the last 14 days (in batches and on the
 * tills), plus a tenth for a good day, and less when a lot of it comes back.
 */
async function bakingPlan() {
  const days = lastDays(14);
  const report = await buildBakeryReport(days);
  const lines = report.products
    .filter((row) => row.baked || row.sold || row.tillQty)
    .map((row) => {
      const soldPerDay = (row.sold + row.tillQty) / 14;
      const returnRate = row.returnRate ?? 0;
      return {
        product: row.name,
        bakedPerDay: Math.round((row.baked / 14) * 10) / 10,
        soldPerDay: Math.round(soldPerDay * 10) / 10,
        returnRatePercent: row.returnRate,
        lost: row.lost,
        suggestedBakePerDay: Math.ceil(soldPerDay * (returnRate > 20 ? 1 : 1.1)),
      };
    });
  return { lines, totals: report.totals, days };
}

const bakeryAdvice = (site, regenerate) =>
  produce({
    type: "bakery",
    site,
    entityName: "Bakery",
    regenerate,
    build: async () => {
      const plan = await bakingPlan();
      const t = plan.totals;
      return {
        plan,
        figures: {
          lastDays: 14,
          perProduct: plan.lines,
          totals: { bakedAtCost: t.bakedValue, soldInBatchesAtCost: t.soldValue, soldOnTills: t.tillRevenue, returnRatePercent: t.returnRate, sellThroughPercent: t.sellThrough, lossesAtCost: t.lossValue, batchesStillOut: t.outstandingCount, stillOutAtCost: t.outstandingValue },
        },
      };
    },
    prompt: ({ figures }) => `You advise the St Michael's bakery. The suggested daily bake per product is already worked out from the last 14 days; don't change it.

${BUSINESS_RULES}

${respondWith(`{"summary": "2-3 sentences on how the bakery is doing and what to change", "notes": [{"product": "name or empty for the bakery as a whole", "note": "up to 6: too much baked, high returns, losses, batches out too long"}], "priority": "high|medium|low", "confidence": 0-100}`)}

BAKERY, LAST 14 DAYS:
${JSON.stringify(figures)}`,
    format: (ai, { plan }) => ({
      title: "How much to bake",
      summary: String(ai.summary || "").trim(),
      priority: ai.priority,
      confidence: ai.confidence,
      data: { plan: plan.lines, notes: (Array.isArray(ai.notes) ? ai.notes : []).slice(0, 6).map((note) => ({ product: String(note?.product || ""), note: String(note?.note || "") })) },
    }),
    fallback: ({ plan }) => ({
      title: "How much to bake",
      summary: plan.lines.length ? "Suggested daily bake per product, from what sold in the last 14 days." : "No bread was baked or sold in the last 14 days.",
      priority: "medium",
      confidence: 60,
      data: { plan: plan.lines, notes: [] },
    }),
  });

/* ─── Hotel ─────────────────────────────────────────────────────────── */

const hotelAdvice = (site, regenerate) =>
  produce({
    type: "hotel",
    site,
    entityName: "Hotel",
    regenerate,
    build: async () => {
      const report = await buildHotelReport(lastDays(30));
      const t = report.totals;
      return {
        figures: {
          lastDays: 30,
          hotelSales: t.revenue,
          roomSales: t.roomRevenue,
          foodDrinksAndOther: t.otherRevenue,
          occupancyPercent: t.occupancy,
          roomNightsSold: t.nights,
          averageRateANight: t.averageRate,
          reservations: { stays: t.stays, tables: t.tables },
          rooms: report.rooms.map((room) => ({ room: room.name, ...(room.isFlat ? { wholeFlat: true } : {}), priceANight: room.rate, nights: room.nights, filledPercent: room.occupancy, sales: room.revenue })),
          topFoodAndDrinks: report.products.slice(0, 8).map((row) => ({ name: row.name, sold: row.qty, sales: row.revenue })),
          requestsWaitingNow: report.now.requests,
        },
      };
    },
    prompt: ({ figures }) => `You advise the manager of the St Michael's Hotel on filling rooms and selling more food and drinks.

${BUSINESS_RULES}

${respondWith(`{"summary": "2-3 sentences", "actions": [{"title": "short", "detail": "specific: which rooms, prices or items", "priority": "high|medium|low"}], "priority": "high|medium|low", "confidence": 0-100}`)}

HOTEL, LAST 30 DAYS:
${JSON.stringify(figures)}`,
    format: (ai) => ({
      title: "Filling the hotel",
      summary: String(ai.summary || "").trim(),
      priority: ai.priority,
      confidence: ai.confidence,
      data: { actions: (Array.isArray(ai.actions) ? ai.actions : []).slice(0, 6).map((action) => ({ title: String(action?.title || ""), detail: String(action?.detail || ""), priority: asPriority(action?.priority) })) },
    }),
  });

/* ─── A product's price ─────────────────────────────────────────────── */

export async function priceAdvice(productId, regenerate = false) {
  const product = await Product.findById(productId).select("name costPrice salePriceIncTax hotelPrice taxRate quantity minStock productType locations isPromotion").lean();
  if (!product) throw Object.assign(new Error("Product not found"), { status: 404 });
  return produce({
    type: "pricing",
    entityId: product._id,
    entityName: product.name,
    regenerate,
    build: async () => {
      const [row] = await Transaction.aggregate([
        { $match: { status: { $in: ["completed", "credit"] }, subStatus: { $ne: "void" }, createdAt: { $gte: new Date(Date.now() - 30 * 86400000) } } },
        { $unwind: "$items" },
        { $match: { "items.productId": product._id } },
        { $group: { _id: null, units: { $sum: { $ifNull: ["$items.qty", "$items.quantity"] } }, last: { $max: "$createdAt" } } },
      ]);
      const cost = Number(product.costPrice) || 0;
      const price = Number(product.salePriceIncTax) || 0;
      return {
        figures: {
          name: product.name,
          kind: product.productType === "room" ? "hotel room, price for one night" : "product",
          sites: product.locations || [],
          cost,
          price,
          ...(product.hotelPrice > 0 ? { hotelChargesInstead: product.hotelPrice } : {}),
          taxRatePercent: Number(product.taxRate) || 0,
          // The Margin the product form shows: profit after tax as a percentage of cost
          marginPercent: marginOf(cost, price, product.taxRate),
          // Prices include tax, so anything lower than this sells at a loss
          lowestPrice: Math.ceil(cost * (1 + (Number(product.taxRate) || 0) / 100)),
          inStock: product.quantity,
          soldLast30Days: row?.units || 0,
          daysSinceLastSale: row?.last ? Math.floor((Date.now() - new Date(row.last).getTime()) / 86400000) : null,
          onPromotion: Boolean(product.isPromotion),
        },
      };
    },
    prompt: ({ figures }) => `You are a pricing adviser for a Nigerian shop and hotel. Recommend a selling price for this ${figures.kind}.

${BUSINESS_RULES}

RULES: never below lowestPrice (the cost plus tax: prices include tax); a product that sells well can keep or raise its margin; one that isn't selling may need a lower price; round to a sensible naira amount.

${respondWith(`{"recommendedPrice": number, "strategy": "keep|raise|lower|promote", "reason": "1-2 sentences", "confidence": 0-100}`)}

PRODUCT:
${JSON.stringify(figures)}`,
    format: (ai, { figures }) => {
      // A price that isn't a real amount means "keep it"; a real one is never below cost plus tax
      const given = ai.recommendedPrice;
      const asked = typeof given === "number" ? given : Number(String(given ?? "").replace(/[^\d.]/g, "")); // "₦1,500" too
      const recommended = Number.isFinite(asked) && asked > 0 ? Math.max(figures.lowestPrice, round(asked)) : figures.price;
      return {
        title: `Price for ${figures.name}`,
        summary: String(ai.reason || "").trim(),
        priority: Math.abs(recommended - figures.price) > figures.price * 0.1 ? "high" : "low",
        confidence: ai.confidence,
        data: {
          recommendedPrice: recommended,
          currentPrice: figures.price,
          cost: figures.cost,
          strategy: recommended === figures.price ? "keep" : String(ai.strategy || "keep"),
          marginPercent: marginOf(figures.cost, recommended, figures.taxRatePercent),
        },
      };
    },
  });
}

/* ─── Listing and deciding ──────────────────────────────────────────── */

export const ADVICE_TYPES = {
  business: businessAdvice,
  restock: restockAdvice,
  products: productAdvice,
  bakery: bakeryAdvice,
  hotel: hotelAdvice,
};

/**
 * Saved advice belongs to a location. Bakery and hotel advice from before locations were recorded is
 * still theirs; older advice about the whole business isn't any one location's, so it isn't shown.
 */
function savedFor(site, types) {
  const own = types.filter((type) => (type === "bakery" && site.isMain) || (type === "hotel" && site.isHotel));
  return { $or: [{ recommendationType: { $in: types }, locationId: site._id }, ...(own.length ? [{ recommendationType: { $in: own }, locationId: null }] : [])] };
}

/**
 * The locations advice can be asked for, each with the kinds that apply there out of `kinds` (what
 * the person may read). One with none is left out.
 */
export async function adviceSites(kinds) {
  const sites = await getSites();
  return sites.map((site) => ({ ...site, kinds: adviceKindsAt(site, kinds) })).filter((site) => site.kinds.length);
}

/** New advice of one kind for one location (from adviceSites). */
export async function generateAdvice(type, site, regenerate = true) {
  const make = ADVICE_TYPES[type];
  if (!make) throw Object.assign(new Error("Unknown kind of advice"), { status: 400 });
  if (!site) throw Object.assign(new Error("Choose a location for the advice"), { status: 400 });
  if (!site.kinds.includes(type)) throw Object.assign(new Error(`That kind of advice isn't for ${site.name}`), { status: 400 });
  return make(site, regenerate);
}

/** One location's saved advice of the given kinds: waiting first, then the most urgent, then the newest. */
export async function listAdvice({ types, site, status, limit = 50 }) {
  const query = savedFor(site, types);
  if (status) query.status = status;
  const rows = await AIRecommendation.find(query).sort({ generatedAt: -1 }).limit(Math.min(100, Number(limit) || 50)).lean();
  const rank = (row) => [STATUS_RANK[row.status] ?? 9, PRIORITY_RANK[row.priority] ?? 9];
  // Array.sort keeps equal rows in place, so the newest stays first within each group
  return rows.sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1]);
}

const DECISIONS = {
  approve: { from: ["pending"], set: (name) => ({ status: "approved", decidedBy: name, decidedAt: new Date() }) },
  reject: { from: ["pending", "approved"], set: (name, reason) => ({ status: "rejected", decidedBy: name, decidedAt: new Date(), rejectedReason: String(reason || "").slice(0, 500) }) },
  implement: { from: ["approved"], set: () => ({ status: "implemented", implementedAt: new Date() }) },
};

export async function decideAdvice(id, action, { name, reason } = {}) {
  const decision = DECISIONS[action];
  if (!decision) throw Object.assign(new Error("Use approve, reject or implement"), { status: 400 });
  if (!mongoose.Types.ObjectId.isValid(String(id || ""))) throw Object.assign(new Error("Advice not found"), { status: 404 });
  const updated = await AIRecommendation.findOneAndUpdate({ _id: id, status: { $in: decision.from } }, { $set: decision.set(name, reason) }, { new: true }).lean();
  if (!updated) throw Object.assign(new Error("That advice has already been decided. Refresh to see it."), { status: 409 });
  return updated;
}
