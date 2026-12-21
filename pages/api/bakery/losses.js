/**
 * Bakery losses (damaged, stale or burnt bread).
 *
 * POST /api/bakery/losses
 *   { dayKey, items: [{ productId, qty, reason, notes, productionId? }], clientRequestId }
 *   Records Warehouse bakery losses (Pastry products only) as "pending".
 *   Stock does NOT change yet. With productionId the loss is from that baking batch:
 *   it can't be more than what is left of it, and it counts against it straight away
 *   (until rejected), so the till can't send that bread out too.
 *
 * PUT /api/bakery/losses   (admins only)
 *   { id, action: "approve" | "reject", note }
 *   Approving takes the bread off stock and saves an "Operational Loss" in stock
 *   history. Rejecting leaves stock alone.
 */
import mongoose from "mongoose";
import { isAdmin } from "@/lib/auth-middleware";
import { BAKERY_LOSS_REASONS, BakeryLoss, BakeryProduction } from "@/models/Bakery";
import {
  NO_BAKERY_CATEGORY_MESSAGE,
  applyStockChanges,
  findLocation,
  getActor,
  getBakeryCategories,
  getBakeryLocation,
  getProductionUsage,
  loadProductLines,
  newRequestId,
  productionLineKey,
  recordStockMovement,
  resolveDayKey,
  syncDerivedQuantities,
  toMoney,
  toQty,
} from "@/lib/bakery";
import { BakeryError, inTransaction, prepareBakeryWrite, sendBakeryError } from "@/lib/bakeryRoute";

export default async function handler(req, res) {
  if (!(await prepareBakeryWrite(req, res, ["POST", "PUT"]))) return;

  try {
    if (req.method === "POST") return await recordLosses(req, res);
    return await reviewLoss(req, res);
  } catch (error) {
    return sendBakeryError(res, error, "Could not save the loss.");
  }
}

async function recordLosses(req, res) {
  const body = req.body || {};
  const lines = Array.isArray(body.items) ? body.items.filter((line) => line?.productId || Number(line?.qty)) : [];
  if (!lines.length) throw new BakeryError(400, "Add at least one product.");

  const location = await getBakeryLocation();
  if (!location) throw new BakeryError(400, "There's no Warehouse location. Add one in Setup first.");

  const bakeryCategories = await getBakeryCategories();
  if (!bakeryCategories.ids.length) throw new BakeryError(400, NO_BAKERY_CATEGORY_MESSAGE);

  // Load each line on its own: two lines for the same bread can have different reasons.
  const records = [];
  const baseRequestId = newRequestId(body.clientRequestId);
  const dayKey = resolveDayKey(body.dayKey);
  const actor = getActor(req);

  for (const [index, line] of lines.entries()) {
    const { items, error } = await loadProductLines([line], { allowedCategories: bakeryCategories.values });
    if (error) throw new BakeryError(400, error);
    const [item] = items;
    const reason = BAKERY_LOSS_REASONS.includes(line.reason) ? line.reason : "Other";
    const productionId = mongoose.Types.ObjectId.isValid(String(line.productionId || "")) ? new mongoose.Types.ObjectId(String(line.productionId)) : null;
    records.push({
      productionId,
      dayKey,
      locationId: location._id,
      locationName: location.name,
      productId: item.productId,
      name: item.name,
      qty: item.qty,
      unitCost: item.unitCost,
      value: toMoney(item.qty * item.unitCost),
      reason,
      notes: String(line.notes || "").trim().slice(0, 300),
      status: "pending",
      recordedBy: actor,
      clientRequestId: baseRequestId ? `${baseRequestId}:${index}` : undefined,
    });
  }

  // A double submit sends the same ids: save only the lines not saved yet.
  const requestIds = records.map((record) => record.clientRequestId).filter(Boolean);
  const alreadySaved = requestIds.length
    ? new Set((await BakeryLoss.find({ clientRequestId: { $in: requestIds } }).select("clientRequestId").lean()).map((doc) => doc.clientRequestId))
    : new Set();
  const toSave = records.filter((record) => !record.clientRequestId || !alreadySaved.has(record.clientRequestId));

  const fromBatches = toSave.filter((record) => record.productionId);
  if (fromBatches.length) {
    // Losses from a baking batch: checked against what is left of it, in one transaction with
    // anything else taking bread from it (see allocationVersion in models/Bakery.js).
    await inTransaction(async (session) => {
      const productionIds = [...new Set(fromBatches.map((record) => String(record.productionId)))];
      const productions = await BakeryProduction.find({ _id: { $in: productionIds } }).session(session).lean();
      const byId = new Map(productions.map((production) => [String(production._id), production]));
      await BakeryProduction.updateMany({ _id: { $in: productionIds } }, { $inc: { allocationVersion: 1 } }, { session });
      const usage = await getProductionUsage(productionIds, { session });
      const asked = new Map();
      for (const record of fromBatches) {
        const production = byId.get(String(record.productionId));
        const line = production?.items?.find((item) => String(item.productId) === String(record.productId));
        if (!production || production.status === "voided" || !line) {
          throw new BakeryError(400, `${record.name} isn't on that baking batch. Pick the batch again.`);
        }
        record.productionNumber = production.batchNumber;
        const key = productionLineKey(production._id, record.productId);
        asked.set(key, toQty((asked.get(key) || 0) + record.qty));
        const left = toQty(Number(line.qty || 0) - (usage.get(key)?.used || 0));
        if (asked.get(key) > left) {
          throw new BakeryError(409, `Only ${left} ${record.name} ${left === 1 ? "is" : "are"} left of ${production.batchNumber}.`);
        }
      }
      await BakeryLoss.insertMany(toSave, { session });
    });
  } else if (toSave.length) {
    try {
      await BakeryLoss.insertMany(toSave, { ordered: false });
    } catch (error) {
      if (error?.code !== 11000 && !(error?.writeErrors || []).every((entry) => entry?.code === 11000)) throw error;
    }
  }

  return res.status(201).json({
    success: true,
    saved: toSave.length,
    duplicate: toSave.length === 0,
    message: "Sent to an admin for approval. Stock changes once it's approved.",
  });
}

async function reviewLoss(req, res) {
  if (!isAdmin(req)) throw new BakeryError(403, "Only an admin can approve or reject bakery losses.");

  const body = req.body || {};
  const action = String(body.action || "");
  if (!["approve", "reject"].includes(action)) throw new BakeryError(400, "Unknown action.");
  if (!body.id || !mongoose.Types.ObjectId.isValid(String(body.id))) throw new BakeryError(400, "Loss not found.");

  const loss = await BakeryLoss.findById(body.id).lean();
  if (!loss) throw new BakeryError(404, "Loss not found.");
  if (loss.status !== "pending") throw new BakeryError(409, `This loss was already ${loss.status}.`);

  const actor = getActor(req);
  const review = {
    reviewedBy: actor,
    reviewedAt: new Date(),
    reviewNote: String(body.note || "").trim().slice(0, 300),
  };

  if (action === "reject") {
    const updated = await BakeryLoss.findOneAndUpdate(
      { _id: loss._id, status: "pending" },
      { $set: { status: "rejected", ...review } },
      { new: true }
    ).lean();
    if (!updated) throw new BakeryError(409, "This loss was just reviewed by someone else.");
    return res.status(200).json({ success: true, loss: updated });
  }

  const location = (await findLocation(loss.locationId)) || { _id: loss.locationId, name: loss.locationName };
  const { updated, deriveIds } = await inTransaction(async (session) => {
    const claimed = await BakeryLoss.findOneAndUpdate(
      { _id: loss._id, status: "pending" },
      { $set: { status: "approved", ...review } },
      { new: true, session }
    );
    if (!claimed) throw new BakeryError(409, "This loss was just reviewed by someone else.");

    const stock = await applyStockChanges([{ productId: loss.productId, units: -loss.qty }], { session });
    const movement = await recordStockMovement({
      kind: "loss",
      location,
      resolved: stock.resolved,
      costByProduct: new Map([[String(loss.productId), loss.unitCost]]),
      notes: `Bakery loss (${loss.reason}) for ${loss.dayKey}, recorded by ${loss.recordedBy?.name || "staff"}, approved by ${actor.name}${review.reviewNote ? `: ${review.reviewNote}` : ""}`,
      session,
    });
    claimed.stockMovementId = movement._id;
    await claimed.save({ session });
    return { updated: claimed.toObject(), deriveIds: stock.deriveIds };
  });

  await syncDerivedQuantities(deriveIds);
  return res.status(200).json({ success: true, loss: updated });
}
