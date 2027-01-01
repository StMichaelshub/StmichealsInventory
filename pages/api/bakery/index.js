/**
 * GET /api/bakery?date=YYYY-MM-DD
 *
 * The bakery day record for the Warehouse: the baking batches saved that day
 * (removed ones are listed but not counted), the batches sent out at the till that
 * day (to drivers and wholesale customers), the losses, and per product what was
 * baked, sent out, returned, sold in batches, sold as units on the tills, lost,
 * and what is in stock now. Also returns every loss still waiting for an admin.
 *
 * Each baking batch comes with what happened to its bread so far (sent out, sold, back,
 * lost, left; any day), and `openProductions` lists the baking batches of the last week
 * with bread left, for reporting a loss against one.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware, isAdmin } from "@/lib/auth-middleware";
import { BakeryBatch, BakeryLoss, BakeryProduction } from "@/models/Bakery";
import Product from "@/models/Product";
import Store from "@/models/Store";
import { loadStockRules, stockAt } from "@/lib/locationStock";
import Transaction from "@/models/Transactions";
import {
  BAKERY_SALES_CHANNEL,
  describeProduction,
  getBakeryLocation,
  getLagosDayRange,
  getProductionUsage,
  resolveDayKey,
  toMoney,
  toQty,
} from "@/lib/bakery";

const OPEN_PRODUCTION_DAYS = 7;
const shiftDay = (dayKey, days) => new Date(Date.parse(`${dayKey}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;

  if (req.method !== "GET") {
    return res.status(405).json({ success: false, message: "Method not allowed" });
  }

  try {
    await mongooseConnect();

    const dayKey = resolveDayKey(req.query.date);
    const location = await getBakeryLocation();
    if (!location) {
      return res.status(400).json({ success: false, message: "There's no Warehouse location. Add one in Setup first." });
    }

    const dayFilter = { locationId: location._id, dayKey };
    const [rawProduction, batches, losses, pendingLosses, recentProduction] = await Promise.all([
      BakeryProduction.find(dayFilter).sort({ createdAt: -1 }).lean(),
      BakeryBatch.find(dayFilter).sort({ sentAt: -1 }).lean(),
      BakeryLoss.find(dayFilter).sort({ createdAt: -1 }).lean(),
      BakeryLoss.find({ status: "pending" }).sort({ createdAt: 1 }).limit(200).lean(),
      BakeryProduction.find({
        locationId: location._id,
        status: { $ne: "voided" },
        dayKey: { $gte: shiftDay(resolveDayKey(), -(OPEN_PRODUCTION_DAYS - 1)) },
      })
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    // What happened to each baking batch's bread so far (on any day)
    const usage = await getProductionUsage([...rawProduction, ...recentProduction].map((entry) => entry._id));
    const production = rawProduction.map((entry) => describeProduction(entry, usage));
    const openProductions = recentProduction
      .map((entry) => describeProduction(entry, usage))
      .filter((entry) => entry.usageTotals.left > 0)
      .map(({ _id, batchNumber, dayKey: day, createdAt, lines }) => ({
        _id,
        batchNumber,
        dayKey: day,
        createdAt,
        lines: lines.filter((line) => line.left > 0).map(({ productId, name, left }) => ({ productId, name, left })),
      }));

    // One row per product baked, sent out or lost that day.
    const rows = new Map();
    const rowFor = (productId, name, unitCost) => {
      const key = String(productId);
      if (!rows.has(key)) {
        rows.set(key, {
          productId: key,
          name: name || "",
          unitCost: toMoney(unitCost),
          baked: 0,
          bakingBatches: 0,
          sentOut: 0,
          returned: 0,
          soldInBatches: 0,
          stillOut: 0,
          soldHere: 0,
          soldElsewhere: 0,
          lossesApproved: 0,
          lossesPending: 0,
          leftFromBaking: 0,
          inStock: 0,
        });
      }
      return rows.get(key);
    };

    const activeProduction = production.filter((entry) => entry.status !== "voided");
    activeProduction.forEach((entry) =>
      (entry.lines || []).forEach((line) => {
        const row = rowFor(line.productId, line.name, line.unitCost);
        row.baked += Number(line.baked || 0);
        row.bakingBatches += 1;
        row.leftFromBaking += Number(line.left || 0);
      })
    );
    // Batches sent out that day (cancelled ones put everything back, so they don't count).
    const activeBatches = batches.filter((batch) => batch.status !== "cancelled");
    activeBatches.forEach((batch) =>
      (batch.items || []).forEach((item) => {
        const row = rowFor(item.productId, item.name, item.unitCost);
        const out = Number(item.qtyOut || 0);
        row.sentOut += out;
        if (batch.status === "out") {
          row.stillOut += out;
        } else {
          const back = Number(item.qtyReturned || 0);
          row.returned += back;
          row.soldInBatches += out - back;
        }
      })
    );
    losses.forEach((loss) => {
      const row = rowFor(loss.productId, loss.name, loss.unitCost);
      if (loss.status === "approved") row.lossesApproved += Number(loss.qty || 0);
      if (loss.status === "pending") row.lossesPending += Number(loss.qty || 0);
    });

    const productIds = [...rows.keys()];
    if (productIds.length) {
      const objectIds = productIds.map((id) => new mongoose.Types.ObjectId(id));
      const { start, end } = getLagosDayRange(dayKey);

      const [unitSales, products] = await Promise.all([
        // Units sold on the tills that day. Every till sells from the same stock,
        // so sales at other locations are counted too (shown separately).
        Transaction.aggregate([
          {
            $match: {
              createdAt: { $gte: start, $lte: end },
              status: { $in: ["completed", "credit"] },
              salesChannel: { $ne: BAKERY_SALES_CHANNEL },
            },
          },
          { $unwind: "$items" },
          // Till sales may store the product id as text or as an id.
          { $match: { "items.productId": { $in: [...objectIds, ...productIds] } } },
          {
            $group: {
              _id: {
                productId: { $toString: "$items.productId" },
                here: {
                  $or: [
                    { $eq: [{ $toString: "$locationId" }, String(location._id)] },
                    { $eq: ["$location", location.name] },
                  ],
                },
              },
              qty: { $sum: { $ifNull: ["$items.qty", { $ifNull: ["$items.quantity", 0] }] } },
            },
          },
        ]),
        Product.find({ _id: { $in: objectIds } }).select("_id name quantity stockByLocation costPrice").lean(),
      ]);

      unitSales.forEach((sale) => {
        const row = rows.get(String(sale._id.productId));
        if (!row) return;
        if (sale._id.here) row.soldHere += Number(sale.qty || 0);
        else row.soldElsewhere += Number(sale.qty || 0);
      });
      const rules = await loadStockRules(Store);
      products.forEach((product) => {
        const row = rows.get(String(product._id));
        if (!row) return;
        row.inStock = stockAt(product, rules, location._id);
        if (!row.name) row.name = product.name;
        if (!row.unitCost) row.unitCost = toMoney(product.costPrice);
      });
    }

    const sheet = [...rows.values()]
      .map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => [key, typeof value === "number" && key !== "unitCost" ? toQty(value) : value])
        )
      )
      .sort((a, b) => a.name.localeCompare(b.name));

    const totals = {
      bakingBatches: activeProduction.length,
      removedBatches: production.length - activeProduction.length,
      bakedQty: toQty(sheet.reduce((sum, row) => sum + row.baked, 0)),
      bakedValue: toMoney(activeProduction.reduce((sum, entry) => sum + Number(entry.totalCost || 0), 0)),
      soldHereQty: toQty(sheet.reduce((sum, row) => sum + row.soldHere, 0)),
      soldElsewhereQty: toQty(sheet.reduce((sum, row) => sum + row.soldElsewhere, 0)),
      batchCount: activeBatches.length,
      batchesOut: activeBatches.filter((batch) => batch.status === "out").length,
      batchValueOut: toMoney(activeBatches.reduce((sum, batch) => sum + Number(batch.valueOut || 0), 0)),
      batchValueSold: toMoney(
        activeBatches.filter((batch) => batch.status === "closed").reduce((sum, batch) => sum + Number(batch.valueSold || 0), 0)
      ),
      batchValueReturned: toMoney(
        activeBatches.filter((batch) => batch.status === "closed").reduce((sum, batch) => sum + Number(batch.valueReturned || 0), 0)
      ),
      batchValueStillOut: toMoney(
        activeBatches.filter((batch) => batch.status === "out").reduce((sum, batch) => sum + Number(batch.valueOut || 0), 0)
      ),
      lossValueApproved: toMoney(losses.filter((loss) => loss.status === "approved").reduce((sum, loss) => sum + Number(loss.value || 0), 0)),
      lossesPending: pendingLosses.length,
      leftFromBaking: toQty(activeProduction.reduce((sum, entry) => sum + Number(entry.usageTotals?.left || 0), 0)),
    };

    return res.status(200).json({
      success: true,
      dayKey,
      location: { _id: location._id, name: location.name },
      canApprove: isAdmin(req),
      // Only an admin can correct or remove a baking batch.
      canEditBatches: isAdmin(req),
      production,
      openProductions,
      batches,
      losses,
      pendingLosses,
      sheet,
      totals,
    });
  } catch (error) {
    console.error("Bakery day sheet error:", error);
    return res.status(500).json({ success: false, message: "Could not load the bakery day." });
  }
}
