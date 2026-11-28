/**
 * POST /api/bakery/production
 * Body: { dayKey, items: [{ productId, qty }], notes, clientRequestId }
 *
 * Only products in the Pastry category (or a category under it) are accepted.
 * Saves a baking batch for the Warehouse (numbered BK-YYYYMMDD-NNN) and adds the
 * bread to stock straight away, so the Warehouse till can sell it as units.
 * If a product (or its category) isn't on the Warehouse till yet, it is added.
 * Also saves a "Bakery production" restock in stock history.
 */
import { BakeryProduction } from "@/models/Bakery";
import {
  NO_BAKERY_CATEGORY_MESSAGE,
  applyStockChanges,
  getActor,
  getBakeryCategories,
  getBakeryLocation,
  loadProductLines,
  newRequestId,
  nextBatchNumber,
  putProductsOnTill,
  recordStockMovement,
  resolveDayKey,
  syncDerivedQuantities,
  toMoney,
} from "@/lib/bakery";
import { BakeryError, inTransaction, isDuplicateKey, prepareBakeryWrite, sendBakeryError } from "@/lib/bakeryRoute";

const duplicateResponse = async (res, clientRequestId) => {
  const existing = await BakeryProduction.findOne({ clientRequestId }).lean();
  return existing ? res.status(200).json({ success: true, duplicate: true, production: existing }) : null;
};

export default async function handler(req, res) {
  if (!(await prepareBakeryWrite(req, res, ["POST"]))) return;

  const body = req.body || {};
  const clientRequestId = newRequestId(body.clientRequestId);

  try {
    if (clientRequestId) {
      const sent = await duplicateResponse(res, clientRequestId);
      if (sent) return sent;
    }

    const location = await getBakeryLocation();
    if (!location) throw new BakeryError(400, "There's no Warehouse location. Add one in Setup first.");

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
                totalCost: toMoney(items.reduce((sum, item) => sum + item.qty * item.unitCost, 0)),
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
  } catch (error) {
    return sendBakeryError(res, error, "Could not save the baking batch.");
  }
}
