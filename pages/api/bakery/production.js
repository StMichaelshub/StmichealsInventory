/**
 * Baking batches for the Warehouse (numbered BK-YYYYMMDD-NNN).
 * Only products in the Pastry category (or a category under it) are accepted.
 *
 * POST /api/bakery/production
 *   { dayKey, items: [{ productId, qty }], notes, clientRequestId }
 *   Saves a baking batch and adds the bread to stock straight away, so the
 *   Warehouse till can sell it as units. If a product (or its category) isn't on
 *   the Warehouse till yet, it is added. Saved in stock history as a
 *   "Bakery production" restock.
 *
 * PUT /api/bakery/production   (admins only, to fix a mistake)
 *   { id, action: "edit", items: [{ productId, qty }], notes, reason, updatedAt }
 *     Changes the batch. Stock moves by the difference only: more bread is a
 *     restock, less bread is an adjustment out.
 *   { id, action: "void", reason, updatedAt }
 *     Removes a batch entered by mistake: its bread comes back off stock. The
 *     record stays (marked removed) so the day can be traced.
 *   Every change is kept in the batch's `edits`. `updatedAt` is the version the
 *   admin was looking at; if someone changed the batch since, the change is refused.
 *   Bread already sent out from the batch at the till (or lost from it) can't be taken
 *   off it: a line can't go below that, and a batch with any of it can't be removed.
 */
import mongoose from "mongoose";
import { isAdmin } from "@/lib/auth-middleware";
import { BakeryProduction } from "@/models/Bakery";
import {
  NO_BAKERY_CATEGORY_MESSAGE,
  applyStockChanges,
  getActor,
  getProductionUsage,
  getBakeryCategories,
  getBakeryLocation,
  loadProductLines,
  newRequestId,
  nextBatchNumber,
  productionLineKey,
  putProductsOnTill,
  recordStockMovement,
  resolveDayKey,
  syncDerivedQuantities,
  toMoney,
  toQty,
} from "@/lib/bakery";
import { BakeryError, inTransaction, isDuplicateKey, prepareBakeryWrite, sendBakeryError } from "@/lib/bakeryRoute";

const NO_WAREHOUSE_MESSAGE = "There's no Warehouse location. Add one in Setup first.";

const duplicateResponse = async (res, clientRequestId) => {
  const existing = await BakeryProduction.findOne({ clientRequestId }).lean();
  return existing ? res.status(200).json({ success: true, duplicate: true, production: existing }) : null;
};

const qty = (value) => Number(value || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 });
const sumCost = (items) => toMoney(items.reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.unitCost || 0), 0));

export default async function handler(req, res) {
  if (!(await prepareBakeryWrite(req, res, ["POST", "PUT"]))) return;

  try {
    if (req.method === "POST") return await createBatch(req, res);
    return await changeBatch(req, res);
  } catch (error) {
    return sendBakeryError(res, error, "Could not save the baking batch.");
  }
}

async function createBatch(req, res) {
  const body = req.body || {};
  const clientRequestId = newRequestId(body.clientRequestId);

  if (clientRequestId) {
    const sent = await duplicateResponse(res, clientRequestId);
    if (sent) return sent;
  }

  const location = await getBakeryLocation();
  if (!location) throw new BakeryError(400, NO_WAREHOUSE_MESSAGE);

  const bakeryCategories = await getBakeryCategories();
  if (!bakeryCategories.ids.length) throw new BakeryError(400, NO_BAKERY_CATEGORY_MESSAGE);

  const { items, error } = await loadProductLines(body.items, { allowedCategories: bakeryCategories.values });
  if (error) throw new BakeryError(400, error);

  const dayKey = resolveDayKey(body.dayKey);
  const actor = getActor(req);
  const costByProduct = new Map(items.map((item) => [String(item.productId), item.unitCost]));
  const notes = String(body.notes || "").trim().slice(0, 500);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const batchNumber = await nextBatchNumber(BakeryProduction, "BK", dayKey);
      const { production, deriveIds, addedToTill } = await inTransaction(async (session) => {
        const [created] = await BakeryProduction.create(
          [
            {
              dayKey,
              batchNumber,
              locationId: location._id,
              locationName: location.name,
              items: items.map(({ productId, name, qty, unitCost }) => ({ productId, name, qty, unitCost })),
              totalCost: sumCost(items),
              notes,
              recordedBy: actor,
              clientRequestId,
            },
          ],
          { session }
        );

        const stock = await applyStockChanges(
          items.map((item) => ({ productId: item.productId, units: item.qty })),
          { session }
        );
        const tillChanges = await putProductsOnTill(
          items.map((item) => item.productId),
          location,
          { session }
        );
        const movement = await recordStockMovement({
          kind: "production",
          location,
          resolved: stock.resolved,
          costByProduct,
          reference: batchNumber,
          notes: `Baking batch ${batchNumber} for ${dayKey} by ${actor.name}${notes ? `: ${notes}` : ""}`,
          session,
        });
        created.stockMovementId = movement._id;
        await created.save({ session });
        return { production: created.toObject(), deriveIds: stock.deriveIds, addedToTill: tillChanges };
      });

      await syncDerivedQuantities(deriveIds);
      return res.status(201).json({ success: true, production, addedToTill });
    } catch (error) {
      if (clientRequestId && isDuplicateKey(error, "clientRequestId")) {
        const sent = await duplicateResponse(res, clientRequestId);
        if (sent) return sent;
      }
      // Another baking batch took this number (or its stock reference) at the same moment.
      if (isDuplicateKey(error, "batchNumber") || isDuplicateKey(error, "transRef")) continue;
      throw error;
    }
  }
  throw new BakeryError(409, "Couldn't number the baking batch. Please try again.");
}

async function changeBatch(req, res) {
  if (!isAdmin(req)) throw new BakeryError(403, "Only an admin can change or remove a baking batch.");

  const body = req.body || {};
  const action = String(body.action || "");
  if (!["edit", "void"].includes(action)) throw new BakeryError(400, "Unknown action.");
  if (!mongoose.Types.ObjectId.isValid(String(body.id || ""))) throw new BakeryError(400, "Baking batch not found.");

  const reason = String(body.reason || "").trim().slice(0, 300);
  if (!reason) {
    throw new BakeryError(400, action === "void" ? "Say why this batch is being removed." : "Say what the mistake was.");
  }

  const batch = await BakeryProduction.findById(body.id).lean();
  if (!batch) throw new BakeryError(404, "Baking batch not found.");
  if (batch.status === "voided") throw new BakeryError(409, "This baking batch was already removed.");
  const seenVersion = body.updatedAt ? new Date(body.updatedAt).getTime() : NaN;
  if (Number.isFinite(seenVersion) && seenVersion !== new Date(batch.updatedAt).getTime()) {
    throw new BakeryError(409, "Someone changed this baking batch since you opened it. Refresh and try again.");
  }

  // The new lines. Bread already on the batch keeps the cost it was saved with.
  let newItems = [];
  let notes = batch.notes || "";
  if (action === "edit") {
    const bakeryCategories = await getBakeryCategories();
    const onBatch = new Set(batch.items.map((item) => String(item.productId)));
    const { items, error } = await loadProductLines(body.items, {
      allowedCategories: bakeryCategories.values,
      alwaysAllowIds: onBatch,
    });
    if (error) throw new BakeryError(400, error === "Add at least one product." ? "A batch needs at least one product. To take it all off, remove the batch instead." : error);
    const savedCost = new Map(batch.items.map((item) => [String(item.productId), item.unitCost]));
    newItems = items.map(({ productId, name, qty, unitCost }) => ({
      productId,
      name,
      qty,
      unitCost: savedCost.has(String(productId)) ? savedCost.get(String(productId)) : unitCost,
    }));
    notes = body.notes === undefined ? notes : String(body.notes || "").trim().slice(0, 500);
  }

  // Stock moves by the difference only.
  const oldQty = new Map(batch.items.map((item) => [String(item.productId), Number(item.qty || 0)]));
  const newQty = new Map(newItems.map((item) => [String(item.productId), Number(item.qty || 0)]));
  const names = new Map([...batch.items, ...newItems].map((item) => [String(item.productId), item.name]));
  const changes = [...new Set([...oldQty.keys(), ...newQty.keys()])]
    .map((productId) => ({
      productId,
      name: names.get(productId),
      before: oldQty.get(productId) || 0,
      after: newQty.get(productId) || 0,
    }))
    .map((change) => ({ ...change, difference: toQty(change.after - change.before) }))
    .filter((change) => change.difference);

  if (action === "edit" && !changes.length && notes === (batch.notes || "")) {
    throw new BakeryError(400, "Nothing was changed.");
  }

  const location = (await getBakeryLocation()) || { _id: batch.locationId, name: batch.locationName, categoryIds: [] };
  const actor = getActor(req);
  const now = new Date();
  const editNumber = (batch.edits?.length || 0) + 1;
  const totalAfter = action === "void" ? 0 : sumCost(newItems);
  const editEntry = {
    action,
    at: now,
    by: actor,
    reason,
    before: batch.items,
    after: newItems,
    notesBefore: batch.notes || "",
    notesAfter: notes,
    totalBefore: toMoney(batch.totalCost),
    totalAfter,
    stockMovementIds: [],
  };
  // allocationVersion: a batch out at the till taking bread from this batch at the same moment conflicts
  const update =
    action === "void"
      ? { $set: { status: "voided", voidedBy: actor, voidedAt: now, voidReason: reason }, $push: { edits: editEntry }, $inc: { allocationVersion: 1 } }
      : { $set: { items: newItems, totalCost: totalAfter, notes }, $push: { edits: editEntry }, $inc: { allocationVersion: 1 } };

  const { updated, deriveIds, addedToTill } = await inTransaction(async (session) => {
    // Claim the batch at the version just read, so two admins can't both apply a change.
    const claimed = await BakeryProduction.findOneAndUpdate(
      { _id: batch._id, status: { $ne: "voided" }, updatedAt: batch.updatedAt },
      update,
      { new: true, session }
    );
    if (!claimed) throw new BakeryError(409, "Someone changed this baking batch at the same moment. Refresh and try again.");

    // Bread that has gone out at the till (or was lost) stays on the batch.
    const usage = await getProductionUsage([batch._id], { session });
    const problems = [];
    for (const productId of new Set([...oldQty.keys(), ...newQty.keys()])) {
      const used = usage.get(productionLineKey(batch._id, productId));
      if (!used) continue;
      const taken = toQty(used.sentOut + used.lostPending + used.lostApproved);
      if (action === "void") {
        if (taken > 0) problems.push(`${names.get(productId)} (${qty(used.sentOut)} sent out${used.lostPending + used.lostApproved ? `, ${qty(used.lostPending + used.lostApproved)} lost` : ""})`);
      } else if ((newQty.get(productId) || 0) < used.used) {
        problems.push(`${names.get(productId)} can't go below ${qty(used.used)}: that much is out with staff, sold or lost`);
      }
    }
    if (problems.length) {
      throw new BakeryError(
        409,
        action === "void"
          ? `This batch can't be removed: its bread has already gone out at the till: ${problems.join("; ")}. Correct the quantities instead, or cancel those batch-outs at the till first.`
          : `${problems.join("; ")}.`
      );
    }

    const stock = changes.length
      ? await applyStockChanges(changes.map((change) => ({ productId: change.productId, units: change.difference })), { session })
      : { resolved: [], deriveIds: [] };

    const newProducts = changes.filter((change) => !oldQty.has(change.productId)).map((change) => change.productId);
    const tillChanges = newProducts.length
      ? await putProductsOnTill(newProducts, location, { session })
      : { products: [], categories: [] };

    // Stock history: bread added is a restock, bread taken off is an adjustment out.
    const differenceByProduct = new Map(changes.map((change) => [change.productId, change.difference]));
    const costByProduct = new Map([...batch.items, ...newItems].map((item) => [String(item.productId), item.unitCost]));
    const label = action === "void" ? `Removed baking batch ${batch.batchNumber}` : `Correction ${editNumber} to baking batch ${batch.batchNumber}`;
    const movementNotes = `${label} (${batch.dayKey}) by ${actor.name}: ${reason}`;
    const reference = action === "void" ? `${batch.batchNumber}-VOID` : `${batch.batchNumber}-C${editNumber}`;
    const added = stock.resolved.filter((entry) => differenceByProduct.get(String(entry.sourceProductId)) > 0);
    const removed = stock.resolved.filter((entry) => differenceByProduct.get(String(entry.sourceProductId)) < 0);
    const movementIds = [];
    if (added.length) {
      const movement = await recordStockMovement({
        kind: "production", location, resolved: added, costByProduct, reference: `${reference}-IN`, notes: movementNotes, session,
      });
      movementIds.push(movement._id);
    }
    if (removed.length) {
      const movement = await recordStockMovement({
        kind: "correction", location, resolved: removed, costByProduct, reference: `${reference}-OUT`, notes: movementNotes, session,
      });
      movementIds.push(movement._id);
    }
    if (movementIds.length) {
      claimed.edits[claimed.edits.length - 1].stockMovementIds = movementIds;
      await claimed.save({ session });
    }

    return { updated: claimed.toObject(), deriveIds: stock.deriveIds, addedToTill: tillChanges };
  });

  await syncDerivedQuantities(deriveIds);
  return res.status(200).json({ success: true, production: updated, stockChanges: changes, addedToTill });
}
