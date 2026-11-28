/**
 * POST /api/bakery/production
 * Body: { dayKey, locationId, items: [{ productId, qty }], notes, clientRequestId }
 *
 * Records bread baked on a day and adds it to stock straight away. Also saves a
 * "Bakery production" restock in stock history.
 */
import { BakeryProduction } from "@/models/Bakery";
import {
  applyStockChanges,
  findLocation,
  getActor,
  loadProductLines,
  newRequestId,
  recordStockMovement,
  resolveDayKey,
  syncDerivedQuantities,
  toMoney,
} from "@/lib/bakery";
import { BakeryError, inTransaction, isDuplicateKey, prepareBakeryWrite, sendBakeryError } from "@/lib/bakeryRoute";

export default async function handler(req, res) {
  if (!(await prepareBakeryWrite(req, res, ["POST"]))) return;

  const body = req.body || {};
  const clientRequestId = newRequestId(body.clientRequestId);

  try {
    if (clientRequestId) {
      const existing = await BakeryProduction.findOne({ clientRequestId }).lean();
      if (existing) return res.status(200).json({ success: true, duplicate: true, production: existing });
    }

    const location = await findLocation(body.locationId);
    if (!location) throw new BakeryError(400, "Choose a location.");

    const { items, error } = await loadProductLines(body.items);
    if (error) throw new BakeryError(400, error);

    const dayKey = resolveDayKey(body.dayKey);
    const actor = getActor(req);
    const costByProduct = new Map(items.map((item) => [String(item.productId), item.unitCost]));

    const { production, deriveIds } = await inTransaction(async (session) => {
      const [created] = await BakeryProduction.create(
        [
          {
            dayKey,
            locationId: location._id,
            locationName: location.name,
            items: items.map(({ productId, name, qty, unitCost }) => ({ productId, name, qty, unitCost })),
            totalCost: toMoney(items.reduce((sum, item) => sum + item.qty * item.unitCost, 0)),
            notes: String(body.notes || "").trim().slice(0, 500),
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
      const movement = await recordStockMovement({
        kind: "production",
        location,
        resolved: stock.resolved,
        costByProduct,
        notes: `Bakery production for ${dayKey} by ${actor.name}`,
        session,
      });
      created.stockMovementId = movement._id;
      await created.save({ session });
      return { production: created.toObject(), deriveIds: stock.deriveIds };
    });

    await syncDerivedQuantities(deriveIds);
    return res.status(201).json({ success: true, production });
  } catch (error) {
    if (clientRequestId && isDuplicateKey(error, "clientRequestId")) {
      const existing = await BakeryProduction.findOne({ clientRequestId }).lean();
      return res.status(200).json({ success: true, duplicate: true, production: existing });
    }
    return sendBakeryError(res, error, "Could not save the baking.");
  }
}
