/**
 * GET /api/bakery/report?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Bakery report for the Warehouse over a range of Lagos days (at most a year):
 *   totals     baked, sent out, sold in batches, returned, still out, losses, till sales
 *   daily      the same per day (for the chart)
 *   products   per product
 *   people     per bakery sales person / wholesale customer
 *   bakings    each baking batch and what happened to its bread (sent, sold, back, lost, left)
 *   outstanding  every batch still out, of any day, oldest first
 *
 * Batch-outs are counted on the day they were sent out (their sale is dated that day too).
 * Values are at cost; till sales of bakery products are at their sale price.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware } from "@/lib/auth-middleware";
import { BakeryBatch, BakeryLoss, BakeryProduction } from "@/models/Bakery";
import Product from "@/models/Product";
import Transaction from "@/models/Transactions";
import {
  BAKERY_SALES_CHANNEL,
  describeProduction,
  getBakeryCategories,
  getBakeryLocation,
  getLagosDayRange,
  getProductionUsage,
  resolveDayKey,
  toMoney,
  toQty,
} from "@/lib/bakery";

const MAX_DAYS = 366;
const DAY_MS = 86400000;
const shiftDay = (dayKey, days) => new Date(Date.parse(`${dayKey}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);
const lagosDayOf = (date) => new Date(new Date(date).getTime() + 3600000).toISOString().slice(0, 10);
const ratio = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

const emptyDay = (dayKey) => ({
  dayKey,
  bakedQty: 0,
  bakedValue: 0,
  sentQty: 0,
  sentValue: 0,
  soldQty: 0,
  soldValue: 0,
  returnedQty: 0,
  returnedValue: 0,
  lossQty: 0,
  lossValue: 0,
  tillQty: 0,
  tillRevenue: 0,
});

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (req.method !== "GET") return res.status(405).json({ success: false, message: "Method not allowed" });

  try {
    await mongooseConnect();

    let to = resolveDayKey(req.query.to);
    let from = resolveDayKey(req.query.from || shiftDay(to, -6));
    if (from > to) [from, to] = [to, from];
    if (daysBetween(from, to) >= MAX_DAYS) from = shiftDay(to, -(MAX_DAYS - 1));

    const location = await getBakeryLocation();
    if (!location) {
      return res.status(400).json({ success: false, message: "There's no Warehouse location. Add one in Setup first." });
    }

    const inRange = { locationId: location._id, dayKey: { $gte: from, $lte: to } };
    const [productions, batches, losses, outstanding, categories] = await Promise.all([
      BakeryProduction.find({ ...inRange, status: { $ne: "voided" } }).sort({ createdAt: 1 }).lean(),
      BakeryBatch.find(inRange).sort({ sentAt: 1 }).lean(),
      BakeryLoss.find(inRange).lean(),
      BakeryBatch.find({ locationId: location._id, status: "out" }).sort({ sentAt: 1 }).limit(500).lean(),
      getBakeryCategories(),
    ]);

    const usage = await getProductionUsage(productions.map((entry) => entry._id));
    const bakings = productions.map((entry) => describeProduction(entry, usage));

    // Every day of the range, so the chart has no gaps
    const days = new Map();
    for (let index = 0; index <= daysBetween(from, to); index += 1) {
      const key = shiftDay(from, index);
      days.set(key, emptyDay(key));
    }
    const day = (key) => days.get(key) || days.set(key, emptyDay(key)).get(key);

    const products = new Map();
    const product = (productId, name, unitCost) => {
      const key = String(productId);
      if (!products.has(key)) {
        products.set(key, {
          productId: key,
          name: name || "",
          unitCost: toMoney(unitCost),
          baked: 0,
          bakedValue: 0,
          sentOut: 0,
          sold: 0,
          soldValue: 0,
          returned: 0,
          stillOut: 0,
          lost: 0,
          lostValue: 0,
          left: 0,
          tillQty: 0,
          tillRevenue: 0,
          inStock: 0,
        });
      }
      const row = products.get(key);
      if (!row.name && name) row.name = name;
      return row;
    };

    // Baking
    for (const entry of bakings) {
      const target = day(entry.dayKey);
      for (const line of entry.lines) {
        const value = line.baked * line.unitCost;
        target.bakedQty += line.baked;
        target.bakedValue += value;
        const row = product(line.productId, line.name, line.unitCost);
        row.baked += line.baked;
        row.bakedValue += value;
        row.left += line.left;
      }
    }

    // Batches out (on the day sent), and per person
    const people = new Map();
    const person = (batch) => {
      const type = batch.recipientType || "driver";
      const key = batch.staffId ? `staff:${batch.staffId}` : batch.customerId ? `customer:${batch.customerId}` : `name:${String(batch.customerName || "").trim().toLowerCase()}`;
      if (!people.has(key)) {
        people.set(key, {
          key,
          type,
          name: batch.customerName || "",
          phone: batch.customerPhone || "",
          batches: 0,
          openBatches: 0,
          sentQty: 0,
          sentValue: 0,
          soldQty: 0,
          soldValue: 0,
          returnedQty: 0,
          returnedValue: 0,
          stillOutValue: 0,
          lastSentAt: null,
        });
      }
      return people.get(key);
    };

    let cancelledBatches = 0;
    for (const batch of batches) {
      if (batch.status === "cancelled") {
        cancelledBatches += 1;
        continue;
      }
      const target = day(batch.dayKey);
      const who = person(batch);
      who.batches += 1;
      if (!who.lastSentAt || new Date(batch.sentAt) > new Date(who.lastSentAt)) who.lastSentAt = batch.sentAt;
      for (const item of batch.items || []) {
        const out = Number(item.qtyOut || 0);
        const cost = Number(item.unitCost || 0);
        const row = product(item.productId, item.name, cost);
        target.sentQty += out;
        target.sentValue += out * cost;
        who.sentQty += out;
        who.sentValue += out * cost;
        row.sentOut += out;
        if (batch.status === "out") {
          row.stillOut += out;
          who.stillOutValue += out * cost;
        } else {
          const back = Number(item.qtyReturned || 0);
          const sold = out - back;
          target.soldQty += sold;
          target.soldValue += sold * cost;
          target.returnedQty += back;
          target.returnedValue += back * cost;
          who.soldQty += sold;
          who.soldValue += sold * cost;
          who.returnedQty += back;
          who.returnedValue += back * cost;
          row.sold += sold;
          row.soldValue += sold * cost;
          row.returned += back;
        }
      }
      if (batch.status === "out") who.openBatches += 1;
    }

    // Approved losses (waiting ones are listed separately)
    let pendingLossCount = 0;
    let pendingLossValue = 0;
    for (const loss of losses) {
      if (loss.status === "pending") {
        pendingLossCount += 1;
        pendingLossValue += Number(loss.value || 0);
        continue;
      }
      if (loss.status !== "approved") continue;
      const target = day(loss.dayKey);
      target.lossQty += Number(loss.qty || 0);
      target.lossValue += Number(loss.value || 0);
      const row = product(loss.productId, loss.name, loss.unitCost);
      row.lost += Number(loss.qty || 0);
      row.lostValue += Number(loss.value || 0);
    }

    // Till sales of bakery products (every till sells from the same stock)
    const bakeryProducts = await Product.find({
      $or: [{ category: { $in: categories.values } }, { _id: { $in: [...products.keys()].map((id) => new mongoose.Types.ObjectId(id)) } }],
    })
      .select("_id name costPrice quantity")
      .lean();
    const productIds = bakeryProducts.map((entry) => entry._id);
    const { start } = getLagosDayRange(from);
    const { end } = getLagosDayRange(to);
    const tillSales = productIds.length
      ? await Transaction.aggregate([
          {
            $match: {
              createdAt: { $gte: start, $lte: end },
              status: { $in: ["completed", "credit"] },
              salesChannel: { $ne: BAKERY_SALES_CHANNEL },
            },
          },
          { $unwind: "$items" },
          { $match: { "items.productId": { $in: [...productIds, ...productIds.map(String)] } } },
          {
            $project: {
              createdAt: 1,
              productId: { $toString: "$items.productId" },
              qty: { $ifNull: ["$items.qty", { $ifNull: ["$items.quantity", 0] }] },
              price: { $ifNull: ["$items.price", { $ifNull: ["$items.salePriceIncTax", 0] }] },
              here: {
                $or: [
                  { $eq: [{ $toString: "$locationId" }, String(location._id)] },
                  { $eq: ["$location", location.name] },
                ],
              },
            },
          },
        ])
      : [];
    let tillHereQty = 0;
    for (const sale of tillSales) {
      const qty = Number(sale.qty || 0);
      const revenue = qty * Number(sale.price || 0);
      const target = day(lagosDayOf(sale.createdAt));
      target.tillQty += qty;
      target.tillRevenue += revenue;
      const known = bakeryProducts.find((entry) => String(entry._id) === sale.productId);
      const row = product(sale.productId, known?.name, known?.costPrice);
      row.tillQty += qty;
      row.tillRevenue += revenue;
      if (sale.here) tillHereQty += qty;
    }
    for (const entry of bakeryProducts) {
      const row = products.get(String(entry._id));
      if (row) row.inStock = Number(entry.quantity || 0);
    }

    // Round everything for display
    const roundRow = (row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          typeof value === "number" ? (/Value|Revenue|unitCost/.test(key) ? toMoney(value) : toQty(value)) : value,
        ])
      );

    const daily = [...days.values()].sort((a, b) => a.dayKey.localeCompare(b.dayKey)).map(roundRow);
    const sum = (key) => daily.reduce((total, entry) => total + Number(entry[key] || 0), 0);
    const productRows = [...products.values()]
      .filter((row) => row.baked || row.sentOut || row.tillQty || row.lost)
      .map((row) => ({ ...roundRow(row), returnRate: ratio(row.returned, row.sold + row.returned) }))
      .sort((a, b) => b.soldValue + b.tillRevenue - (a.soldValue + a.tillRevenue) || a.name.localeCompare(b.name));
    const peopleRows = [...people.values()]
      .map((row) => ({ ...roundRow(row), returnRate: ratio(row.returnedQty, row.soldQty + row.returnedQty) }))
      .sort((a, b) => b.soldValue - a.soldValue || b.sentValue - a.sentValue);

    const now = Date.now();
    const outstandingRows = outstanding.map((batch) => ({
      _id: batch._id,
      batchNumber: batch.batchNumber,
      dayKey: batch.dayKey,
      sentAt: batch.sentAt,
      ageHours: Math.max(0, Math.round((now - new Date(batch.sentAt).getTime()) / 3600000)),
      recipientType: batch.recipientType || "driver",
      name: batch.customerName,
      valueOut: toMoney(batch.valueOut),
      qtyOut: toQty((batch.items || []).reduce((total, item) => total + Number(item.qtyOut || 0), 0)),
      sentBy: batch.sentBy?.name || "",
    }));

    const soldQty = sum("soldQty");
    const returnedQty = sum("returnedQty");
    const bakedQty = sum("bakedQty");
    const totals = {
      bakingBatches: productions.length,
      bakedQty: toQty(bakedQty),
      bakedValue: toMoney(sum("bakedValue")),
      batches: batches.length - cancelledBatches,
      cancelledBatches,
      sentQty: toQty(sum("sentQty")),
      sentValue: toMoney(sum("sentValue")),
      soldQty: toQty(soldQty),
      soldValue: toMoney(sum("soldValue")),
      returnedQty: toQty(returnedQty),
      returnedValue: toMoney(sum("returnedValue")),
      stillOutQty: toQty(productRows.reduce((total, row) => total + row.stillOut, 0)),
      stillOutValue: toMoney(peopleRows.reduce((total, row) => total + row.stillOutValue, 0)),
      lossQty: toQty(sum("lossQty")),
      lossValue: toMoney(sum("lossValue")),
      pendingLossCount,
      pendingLossValue: toMoney(pendingLossValue),
      tillQty: toQty(sum("tillQty")),
      tillHereQty: toQty(tillHereQty),
      tillRevenue: toMoney(sum("tillRevenue")),
      leftFromBaking: toQty(bakings.reduce((total, entry) => total + entry.usageTotals.left, 0)),
      // Of the bread that came back from closed batches, how much was returned
      returnRate: ratio(returnedQty, soldQty + returnedQty),
      // Bread baked in the range that was sold (in batches or on a till)
      sellThrough: ratio(soldQty + sum("tillQty"), bakedQty),
      outstandingCount: outstandingRows.length,
      outstandingValue: toMoney(outstandingRows.reduce((total, row) => total + row.valueOut, 0)),
    };

    return res.status(200).json({
      success: true,
      from,
      to,
      location: { _id: location._id, name: location.name },
      totals,
      daily,
      products: productRows,
      people: peopleRows,
      bakings: bakings.map((entry) => ({
        _id: entry._id,
        batchNumber: entry.batchNumber,
        dayKey: entry.dayKey,
        createdAt: entry.createdAt,
        recordedBy: entry.recordedBy?.name || "",
        totalCost: toMoney(entry.totalCost),
        lines: entry.lines,
        usageTotals: entry.usageTotals,
      })),
      outstanding: outstandingRows,
    });
  } catch (error) {
    console.error("Bakery report error:", error);
    return res.status(500).json({ success: false, message: "Could not build the bakery report." });
  }
}
