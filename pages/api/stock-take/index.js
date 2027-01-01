// pages/api/stock-take/index.js
import { mongooseConnect } from "@/lib/mongodb";
import StockTake from "@/models/StockTake";
import { authMiddleware, isStaff } from "@/lib/auth-middleware";
import { generateStockTakeRef, groupByProduct, productBaseName, productCount, tidyQuantity } from "@/lib/stockTakeCounts";

/** Most products listed under "Highest Variance Items" on the report. */
const REPORT_ITEMS = 15;

/**
 * The products that finished stock takes found furthest from the system, by value: the biggest
 * difference of each product. Only lines that can hold a difference are read.
 */
async function findBiggestDifferences(filter) {
  const finished = ["completed", "approved"].filter((status) => !filter.status || filter.status === status);
  const stockTakes = await StockTake.aggregate([
    { $match: { ...filter, status: { $in: finished } } },
    { $sort: { createdAt: -1 } },
    { $limit: 200 },
    {
      $project: {
        reference: 1,
        createdAt: 1,
        items: {
          $filter: {
            input: "$items",
            as: "item",
            cond: { $or: [{ $ne: ["$$item.variance", 0] }, { $gt: ["$$item.qtyPerPack", 1] }] },
          },
        },
      },
    },
  ]);

  const worst = new Map();
  for (const stockTake of stockTakes) {
    for (const group of groupByProduct(stockTake.items)) {
      const { net, value, size, hasVariance } = productCount(group);
      if (!hasVariance) continue;
      const line = group.main || group.units;
      const known = worst.get(group.productId);
      if (known && Math.abs(known.value) >= Math.abs(value)) continue;
      const system = Number(group.main?.systemQty) || 0;
      worst.set(group.productId, {
        productId: group.productId,
        productName: productBaseName(line.productName),
        barcode: line.barcode || "",
        packSize: group.main && group.units ? size : 0,
        systemQty: tidyQuantity(system),
        countedQty: tidyQuantity(system + net),
        variance: net,
        varianceValue: value,
        stockTakeId: stockTake._id,
        stockTakeRef: stockTake.reference,
        stockTakeDate: stockTake.createdAt,
      });
    }
  }
  return [...worst.values()]
    .sort((a, b) => Math.abs(b.varianceValue) - Math.abs(a.varianceValue) || Math.abs(b.variance) - Math.abs(a.variance))
    .slice(0, REPORT_ITEMS);
}

function buildStockTakeTitle(locationName) {
  const dateLabel = new Date().toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  return [dateLabel, locationName].filter(Boolean).join(" - ");
}

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (!isStaff(req)) {
    return res.status(403).json({ success: false, message: "Insufficient permissions" });
  }

  await mongooseConnect();

  /* ========== GET — List stock takes ========== */
  if (req.method === "GET") {
    try {
      const { status, location, from, to, limit = 50, page = 1, report } = req.query;
      const filter = {};
      if (status) filter.status = status;
      if (location) filter.locationName = location;
      const start = from && new Date(from);
      const end = to && new Date(to);
      if ((start && !Number.isNaN(start.getTime())) || (end && !Number.isNaN(end.getTime()))) {
        filter.createdAt = {
          ...(start && !Number.isNaN(start.getTime()) ? { $gte: start } : {}),
          ...(end && !Number.isNaN(end.getTime()) ? { $lte: end } : {}),
        };
      }

      const skip = (Number(page) - 1) * Number(limit);
      const [stockTakes, total, biggestDifferences] = await Promise.all([
        StockTake.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(Number(limit))
          .select("-items -appliedAdjustments")
          .lean(),
        StockTake.countDocuments(filter),
        report ? findBiggestDifferences(filter) : undefined,
      ]);

      return res.status(200).json({ success: true, stockTakes, total, biggestDifferences });
    } catch (err) {
      console.error("Stock take GET error:", err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /* ========== POST — Create new stock take ========== */
  if (req.method === "POST") {
    try {
      const { locationId, locationName, createdBy } = req.body;

      if (!locationName || !createdBy) {
        return res.status(400).json({ success: false, message: "locationName and createdBy are required" });
      }

      const title = buildStockTakeTitle(locationName);

      const stockTake = await StockTake.create({
        reference: generateStockTakeRef(),
        title,
        description: "",
        locationId: locationId || null,
        locationName,
        type: "full",
        category: "",
        items: [],
        totalItems: 0,
        totalSystemQty: 0,
        createdBy: createdBy || req.user?.name || "",
        status: "in-progress",
        startedAt: new Date(),
      });

      return res.status(201).json({ success: true, stockTake: { ...stockTake.toObject(), items: undefined }, id: stockTake._id });
    } catch (err) {
      console.error("Stock take POST error:", err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  return res.status(405).json({ message: "Method not allowed" });
}
