/**
 * Bakery batches (bread sent out to a seller, sold at cost price).
 *
 * SWITCHED OFF FOR NOW: answers 404 while BAKERY_BATCH_SALES_ENABLED (lib/bakery.js)
 * is false. Kept for the customer bakery system that comes later.
 *
 * POST /api/bakery/batches
 *   { dayKey, customerName, customerPhone, items: [{ productId, qty }], notes, clientRequestId }
 *   Sends a batch out. The bread leaves stock now.
 *
 * PUT /api/bakery/batches
 *   { id, action: "close", returns: [{ productId, qtyReturned }] }
 *     The seller is back: unsold bread goes back into stock (to sell as units),
 *     and the bread that was sold is saved as a sale (sales channel BAKERY_BATCH,
 *     at cost price), so sales reports see it.
 *   { id, action: "cancel", reason }
 *     Sent by mistake: all of it goes back into stock and nothing is sold.
 */
import mongoose from "mongoose";
import { BakeryBatch } from "@/models/Bakery";
import Transaction from "@/models/Transactions";
import { getTodayDateKey } from "@/lib/dateFilter";
import {
  BAKERY_BATCH_SALES_ENABLED,
  BAKERY_SALES_CHANNEL,
  BAKERY_TENDER_NAME,
  applyStockChanges,
  getActor,
  getBakeryLocation,
  loadProductLines,
  newRequestId,
  nextBatchNumber,
  resolveDayKey,
  summarizeBatch,
  syncDerivedQuantities,
  toMoney,
  toQty,
} from "@/lib/bakery";
import { BakeryError, inTransaction, isDuplicateKey, prepareBakeryWrite, sendBakeryError } from "@/lib/bakeryRoute";

export default async function handler(req, res) {
  if (!BAKERY_BATCH_SALES_ENABLED) {
    return res.status(404).json({ success: false, message: "Bakery batch sales are switched off for now." });
  }
  if (!(await prepareBakeryWrite(req, res, ["POST", "PUT"]))) return;

  try {
    if (req.method === "POST") return await sendOut(req, res);
    const action = String(req.body?.action || "");
    if (action === "close") return await closeBatch(req, res);
    if (action === "cancel") return await cancelBatch(req, res);
    throw new BakeryError(400, "Unknown action.");
  } catch (error) {
    return sendBakeryError(res, error, "Could not save the batch.");
  }
}

async function sendOut(req, res) {
  const body = req.body || {};
  const clientRequestId = newRequestId(body.clientRequestId);

  if (clientRequestId) {
    const existing = await BakeryBatch.findOne({ clientRequestId }).lean();
    if (existing) return res.status(200).json({ success: true, duplicate: true, batch: existing });
  }

  const customerName = String(body.customerName || "").trim().slice(0, 120);
  if (!customerName) throw new BakeryError(400, "Enter who the batch is going to.");

  const location = await getBakeryLocation();
  if (!location) throw new BakeryError(400, "There's no Warehouse location. Add one in Setup first.");

  const { items, error } = await loadProductLines(body.items);
  if (error) throw new BakeryError(400, error);

  const dayKey = resolveDayKey(body.dayKey);
  const batchItems = items.map(({ productId, name, category, qty, unitCost }) => ({
    productId,
    name,
    category,
    qtyOut: qty,
    qtyReturned: 0,
    unitCost,
  }));
  const values = summarizeBatch(batchItems);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const batchNumber = await nextBatchNumber(BakeryBatch, "BB", dayKey);
      const { batch, deriveIds } = await inTransaction(async (session) => {
        const [created] = await BakeryBatch.create(
          [
            {
              dayKey,
              locationId: location._id,
              locationName: location.name,
              batchNumber,
              customerName,
              customerPhone: String(body.customerPhone || "").trim().slice(0, 40),
              items: batchItems,
              status: "out",
              ...values,
              valueReturned: 0,
              valueSold: 0,
              notes: String(body.notes || "").trim().slice(0, 500),
              sentBy: getActor(req),
              sentAt: new Date(),
              clientRequestId,
            },
          ],
          { session }
        );
        const stock = await applyStockChanges(
          batchItems.map((item) => ({ productId: item.productId, units: -item.qtyOut })),
          { session }
        );
        return { batch: created.toObject(), deriveIds: stock.deriveIds };
      });

      await syncDerivedQuantities(deriveIds);
      return res.status(201).json({ success: true, batch });
    } catch (error) {
      if (clientRequestId && isDuplicateKey(error, "clientRequestId")) {
        const existing = await BakeryBatch.findOne({ clientRequestId }).lean();
        return res.status(200).json({ success: true, duplicate: true, batch: existing });
      }
      if (isDuplicateKey(error, "batchNumber")) continue; // another batch took this number; try the next
      throw error;
    }
  }
  throw new BakeryError(409, "Couldn't number the batch. Please try again.");
}

async function loadOpenBatch(id) {
  if (!id || !mongoose.Types.ObjectId.isValid(String(id))) throw new BakeryError(400, "Batch not found.");
  const batch = await BakeryBatch.findById(id).lean();
  if (!batch) throw new BakeryError(404, "Batch not found.");
  if (batch.status !== "out") {
    throw new BakeryError(409, batch.status === "closed" ? "This batch is already closed." : "This batch was cancelled.");
  }
  return batch;
}

async function closeBatch(req, res) {
  const body = req.body || {};
  const batch = await loadOpenBatch(body.id);

  const returnsByProduct = new Map();
  for (const entry of Array.isArray(body.returns) ? body.returns : []) {
    const qty = toQty(entry?.qtyReturned || 0);
    if (!Number.isFinite(qty) || qty < 0) throw new BakeryError(400, "Returned quantities can't be negative.");
    returnsByProduct.set(String(entry?.productId || ""), qty);
  }

  const items = batch.items.map((item) => {
    const qtyReturned = returnsByProduct.get(String(item.productId)) || 0;
    if (qtyReturned > item.qtyOut) {
      throw new BakeryError(400, `${item.name}: ${qtyReturned} returned but only ${item.qtyOut} went out.`);
    }
    return { ...item, qtyReturned };
  });
  const values = summarizeBatch(items);
  const actor = getActor(req);
  const now = new Date();
  // The sale belongs to the batch's day, so the bakery sheet and sales reports agree
  // when a batch is closed the next morning.
  const saleDate = batch.dayKey === getTodayDateKey() ? now : new Date(`${batch.dayKey}T23:59:59.000+01:00`);

  const soldItems = items
    .map((item) => ({ ...item, sold: toQty(item.qtyOut - item.qtyReturned) }))
    .filter((item) => item.sold > 0);

  const { updated, deriveIds } = await inTransaction(async (session) => {
    const claimed = await BakeryBatch.findOneAndUpdate(
      { _id: batch._id, status: "out" },
      { $set: { status: "closed", items, ...values, closedBy: actor, closedAt: now } },
      { new: true, session }
    );
    if (!claimed) throw new BakeryError(409, "This batch was just closed by someone else.");

    const returns = items.filter((item) => item.qtyReturned > 0);
    const stock = returns.length
      ? await applyStockChanges(returns.map((item) => ({ productId: item.productId, units: item.qtyReturned })), { session })
      : { deriveIds: [] };

    if (soldItems.length) {
      const [sale] = await Transaction.create(
        [
          {
            dedupeKey: `bakery-batch:${batch._id}`,
            salesChannel: BAKERY_SALES_CHANNEL,
            sourceOrderType: "bakery-batch",
            sourceOrderId: batch.batchNumber,
            status: "completed",
            // Stock already left when the batch went out and returns came back above.
            inventoryUpdated: true,
            tenderType: BAKERY_TENDER_NAME,
            tenderPayments: [{ tenderType: BAKERY_TENDER_NAME, tenderName: BAKERY_TENDER_NAME, amount: values.valueSold }],
            amountPaid: values.valueSold,
            subtotal: values.valueSold,
            tax: 0,
            total: values.valueSold,
            discount: 0,
            change: 0,
            staffName: actor.name,
            location: batch.locationName,
            locationId: batch.locationId,
            customerName: batch.customerName,
            device: "Bakery",
            items: soldItems.map((item) => ({
              productId: item.productId,
              name: item.name,
              category: item.category,
              price: item.unitCost,
              salePriceIncTax: item.unitCost,
              quantity: item.sold,
              qty: item.sold,
              discount: 0,
              netTotal: toMoney(item.sold * item.unitCost),
            })),
            completedAt: now,
            createdAt: saleDate,
            updatedAt: now,
          },
        ],
        { session }
      );
      claimed.transactionId = sale._id;
      await claimed.save({ session });
    }

    return { updated: claimed.toObject(), deriveIds: stock.deriveIds };
  });

  await syncDerivedQuantities(deriveIds);
  return res.status(200).json({ success: true, batch: updated });
}

async function cancelBatch(req, res) {
  const body = req.body || {};
  const batch = await loadOpenBatch(body.id);
  const actor = getActor(req);

  const { updated, deriveIds } = await inTransaction(async (session) => {
    const claimed = await BakeryBatch.findOneAndUpdate(
      { _id: batch._id, status: "out" },
      {
        $set: {
          status: "cancelled",
          cancelledBy: actor,
          cancelledAt: new Date(),
          cancelReason: String(body.reason || "").trim().slice(0, 300),
          valueReturned: 0,
          valueSold: 0,
        },
      },
      { new: true, session }
    );
    if (!claimed) throw new BakeryError(409, "This batch was just closed or cancelled by someone else.");

    const stock = await applyStockChanges(
      batch.items.map((item) => ({ productId: item.productId, units: item.qtyOut })),
      { session }
    );
    return { updated: claimed.toObject(), deriveIds: stock.deriveIds };
  });

  await syncDerivedQuantities(deriveIds);
  return res.status(200).json({ success: true, batch: updated });
}
