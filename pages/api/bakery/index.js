/**
 * GET /api/bakery?date=YYYY-MM-DD&locationId=...
 *
 * The bakery day sheet: baking, batches, losses and, per product, what was
 * baked, sent out, returned, sold in batches, sold as units on the till, lost,
 * and what is in stock now. Also returns every loss still waiting for an admin.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware, isAdmin } from "@/lib/auth-middleware";
import { BakeryBatch, BakeryLoss, BakeryProduction } from "@/models/Bakery";
import Product from "@/models/Product";
import Transaction from "@/models/Transactions";
import { BAKERY_SALES_CHANNEL, findLocation, getLagosDayRange, resolveDayKey, toMoney, toQty } from "@/lib/bakery";

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;

  if (req.method !== "GET") {
    return res.status(405).json({ success: false, message: "Method not allowed" });
  }

  try {
    await mongooseConnect();

    const dayKey = resolveDayKey(req.query.date);
    const location = await findLocation(req.query.locationId);
    if (!location) {
      return res.status(400).json({ success: false, message: "Choose a location." });
    }

    const dayFilter = { locationId: location._id, dayKey };
    const [production, batches, losses, pendingLosses] = await Promise.all([
      BakeryProduction.find(dayFilter).sort({ createdAt: -1 }).lean(),
      BakeryBatch.find(dayFilter).sort({ createdAt: -1 }).lean(),
      BakeryLoss.find(dayFilter).sort({ createdAt: -1 }).lean(),
      BakeryLoss.find({ status: "pending" }).sort({ createdAt: 1 }).limit(200).lean(),
    ]);

    // One row per product touched today.
    const rows = new Map();
    const rowFor = (productId, name, unitCost) => {
      const key = String(productId);
      if (!rows.has(key)) {
        rows.set(key, {
          productId: key,
          name: name || "",
          unitCost: toMoney(unitCost),
          baked: 0,
          sentOut: 0,
          stillOut: 0,
          returned: 0,
          soldInBatches: 0,
          soldAsUnits: 0,
          lossesApproved: 0,
          lossesPending: 0,
          inStock: 0,
        });
      }
      return rows.get(key);
    };

    production.forEach((entry) =>
      (entry.items || []).forEach((item) => {
        rowFor(item.productId, item.name, item.unitCost).baked += Number(item.qty || 0);
      })
    );
    batches
      .filter((batch) => batch.status !== "cancelled")
      .forEach((batch) =>
        (batch.items || []).forEach((item) => {
          const row = rowFor(item.productId, item.name, item.unitCost);
          row.sentOut += Number(item.qtyOut || 0);
          if (batch.status === "out") {
            row.stillOut += Number(item.qtyOut || 0);
          } else {
            row.returned += Number(item.qtyReturned || 0);
            row.soldInBatches += Number(item.qtyOut || 0) - Number(item.qtyReturned || 0);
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
        // Bread sold one by one on the till that day (not the batch sales).
        Transaction.aggregate([
          {
            $match: {
              createdAt: { $gte: start, $lte: end },
              status: { $in: ["completed", "credit"] },
              salesChannel: { $ne: BAKERY_SALES_CHANNEL },
              $or: [{ locationId: location._id }, { location: location.name }],
            },
          },
          { $unwind: "$items" },
          // Till sales may store the product id as text or as an id.
          { $match: { "items.productId": { $in: [...objectIds, ...productIds] } } },
          {
            $group: {
              _id: { $toString: "$items.productId" },
              qty: { $sum: { $ifNull: ["$items.qty", { $ifNull: ["$items.quantity", 0] }] } },
            },
          },
        ]),
        Product.find({ _id: { $in: objectIds } }).select("_id name quantity costPrice").lean(),
      ]);

      unitSales.forEach((sale) => {
        const row = rows.get(String(sale._id));
        if (row) row.soldAsUnits += Number(sale.qty || 0);
      });
      products.forEach((product) => {
        const row = rows.get(String(product._id));
        if (!row) return;
        row.inStock = Number(product.quantity || 0);
        if (!row.name) row.name = product.name;
        if (!row.unitCost) row.unitCost = toMoney(product.costPrice);
      });
    }

    const sheet = [...rows.values()]
      .map((row) => {
        const clean = Object.fromEntries(
          Object.entries(row).map(([key, value]) => [key, typeof value === "number" ? toQty(value) : value])
        );
        // Baked today but not sent out in a batch: stays for unit sales on the till.
        clean.keptBack = toQty(clean.baked - clean.sentOut);
        return clean;
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const activeBatches = batches.filter((batch) => batch.status !== "cancelled");
    const totals = {
      bakedQty: toQty(sheet.reduce((sum, row) => sum + row.baked, 0)),
      bakedValue: toMoney(production.reduce((sum, entry) => sum + Number(entry.totalCost || 0), 0)),
      valueOut: toMoney(activeBatches.reduce((sum, batch) => sum + Number(batch.valueOut || 0), 0)),
      valueReturned: toMoney(
        activeBatches.filter((batch) => batch.status === "closed").reduce((sum, batch) => sum + Number(batch.valueReturned || 0), 0)
      ),
      valueSold: toMoney(
        activeBatches.filter((batch) => batch.status === "closed").reduce((sum, batch) => sum + Number(batch.valueSold || 0), 0)
      ),
      valueStillOut: toMoney(
        activeBatches.filter((batch) => batch.status === "out").reduce((sum, batch) => sum + Number(batch.valueOut || 0), 0)
      ),
      batchesOut: activeBatches.filter((batch) => batch.status === "out").length,
      lossValueApproved: toMoney(losses.filter((loss) => loss.status === "approved").reduce((sum, loss) => sum + Number(loss.value || 0), 0)),
      lossesPending: pendingLosses.length,
    };

    return res.status(200).json({
      success: true,
      dayKey,
      location,
      canApprove: isAdmin(req),
      production,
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
