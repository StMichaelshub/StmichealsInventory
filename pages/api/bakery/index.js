/**
 * GET /api/bakery?date=YYYY-MM-DD
 *
 * The bakery day record for the Warehouse: the baking batches saved that day
 * (removed ones are listed but not counted), the losses, and per product what was
 * baked, sold as units on the tills, lost, and what is in stock now. Also returns
 * every loss still waiting for an admin.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware, isAdmin } from "@/lib/auth-middleware";
import { BakeryLoss, BakeryProduction } from "@/models/Bakery";
import Product from "@/models/Product";
import Transaction from "@/models/Transactions";
import { BAKERY_SALES_CHANNEL, getBakeryLocation, getLagosDayRange, resolveDayKey, toMoney, toQty } from "@/lib/bakery";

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
    const [production, losses, pendingLosses] = await Promise.all([
      BakeryProduction.find(dayFilter).sort({ createdAt: -1 }).lean(),
      BakeryLoss.find(dayFilter).sort({ createdAt: -1 }).lean(),
      BakeryLoss.find({ status: "pending" }).sort({ createdAt: 1 }).limit(200).lean(),
    ]);

    // One row per product baked or lost that day.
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
          soldHere: 0,
          soldElsewhere: 0,
          lossesApproved: 0,
          lossesPending: 0,
          inStock: 0,
        });
      }
      return rows.get(key);
    };

    const activeProduction = production.filter((entry) => entry.status !== "voided");
    activeProduction.forEach((entry) =>
      (entry.items || []).forEach((item) => {
        const row = rowFor(item.productId, item.name, item.unitCost);
        row.baked += Number(item.qty || 0);
        row.bakingBatches += 1;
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
        Product.find({ _id: { $in: objectIds } }).select("_id name quantity costPrice").lean(),
      ]);

      unitSales.forEach((sale) => {
        const row = rows.get(String(sale._id.productId));
        if (!row) return;
        if (sale._id.here) row.soldHere += Number(sale.qty || 0);
        else row.soldElsewhere += Number(sale.qty || 0);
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
      lossValueApproved: toMoney(losses.filter((loss) => loss.status === "approved").reduce((sum, loss) => sum + Number(loss.value || 0), 0)),
      lossesPending: pendingLosses.length,
    };

    return res.status(200).json({
      success: true,
      dayKey,
      location: { _id: location._id, name: location.name },
      canApprove: isAdmin(req),
      // Only an admin can correct or remove a baking batch.
      canEditBatches: isAdmin(req),
      production,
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
