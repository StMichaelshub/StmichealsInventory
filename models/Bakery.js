/**
 * Bakery records (the bakery works from the Warehouse).
 *
 * - BakeryProduction: a baking batch (BK-YYYYMMDD-NNN). Adds to stock straight
 *   away, so the Warehouse till can sell it as units. Only an admin can correct
 *   or remove one afterwards; every change is kept in `edits`.
 * - BakeryBatch: bread sent out at cost to a bakery sales person (staff) or a
 *   wholesale customer. Sent out and closed at the Warehouse till (sales-point-app,
 *   BAKERY tab), and only from baking batches: every line says which baking batch
 *   its bread came from, so what was baked can be followed to what was sold.
 *   The Bakery page here shows them read-only.
 * - BakeryLoss: damaged / stale bread, optionally from a given baking batch.
 *   Waits for an admin; stock is only taken off when an admin approves it.
 *
 * What is left of a baking batch line = baked − (still out + sold in batches)
 * − losses from it (waiting or approved). See getProductionUsage() in lib/bakery.js.
 *
 * Bakery products are ordinary products, so the till keeps selling the same
 * bread as units and every report sees one stock figure.
 */
import mongoose, { Schema, models } from "mongoose";

const PersonSchema = new Schema(
  {
    id: { type: String, default: "" },
    name: { type: String, default: "" },
  },
  { _id: false }
);

const LocationFields = {
  // Lagos calendar day the record belongs to (YYYY-MM-DD)
  dayKey: { type: String, required: true, index: true },
  locationId: { type: Schema.Types.ObjectId, required: true },
  locationName: { type: String, required: true },
};

const ProductionItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, default: "" },
    qty: { type: Number, required: true, min: 0.0001 },
    unitCost: { type: Number, default: 0 },
  },
  { _id: false }
);

// One admin correction to a baking batch (or its removal), kept for the record.
const ProductionEditSchema = new Schema(
  {
    action: { type: String, enum: ["edit", "void"], required: true },
    at: { type: Date, default: Date.now },
    by: { type: PersonSchema, default: () => ({}) },
    reason: { type: String, default: "" },
    before: { type: [ProductionItemSchema], default: [] },
    after: { type: [ProductionItemSchema], default: [] },
    notesBefore: { type: String, default: "" },
    notesAfter: { type: String, default: "" },
    totalBefore: { type: Number, default: 0 },
    totalAfter: { type: Number, default: 0 },
    stockMovementIds: [{ type: Schema.Types.ObjectId, ref: "StockMovement" }],
  },
  { _id: false }
);

const BakeryProductionSchema = new Schema(
  {
    ...LocationFields,
    // Baking batch number, e.g. BK-20261128-002 (also the stock history reference)
    batchNumber: { type: String, required: true, unique: true },
    items: { type: [ProductionItemSchema], default: [] },
    totalCost: { type: Number, default: 0 },
    notes: { type: String, default: "" },
    recordedBy: { type: PersonSchema, default: () => ({}) },
    stockMovementId: { type: Schema.Types.ObjectId, ref: "StockMovement", default: null },
    clientRequestId: { type: String, default: undefined },
    // Raised whenever bread is taken from this batch (till batch out, a loss) or the batch is
    // corrected, inside the same database transaction, so two of those can never both use the
    // same bread: the second one conflicts and is retried with the up-to-date figures.
    allocationVersion: { type: Number, default: 0 },
    // "voided" = removed by an admin (entered by mistake); its stock was taken back off.
    status: { type: String, enum: ["active", "voided"], default: "active" },
    voidedBy: { type: PersonSchema, default: undefined },
    voidedAt: { type: Date, default: null },
    voidReason: { type: String, default: "" },
    edits: { type: [ProductionEditSchema], default: [] },
  },
  { timestamps: true }
);
BakeryProductionSchema.index({ clientRequestId: 1 }, { unique: true, sparse: true });
BakeryProductionSchema.index({ locationId: 1, dayKey: 1 });

const BatchItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, default: "" },
    category: { type: String, default: "" },
    qtyOut: { type: Number, required: true, min: 0.0001 },
    qtyReturned: { type: Number, default: 0, min: 0 },
    // Batches are sold at cost price, fixed when the batch is sent out.
    unitCost: { type: Number, default: 0 },
    // The baking batch this bread came from (batches sent before this was added have none)
    productionId: { type: Schema.Types.ObjectId, ref: "BakeryProduction", default: null },
    productionNumber: { type: String, default: "" },
  },
  { _id: false }
);

// Batches are sent out and closed at the bakery (Warehouse) till. Keep this schema
// in step with sales-point-app/src/models/Bakery.js (same collection).
const BakeryBatchSchema = new Schema(
  {
    ...LocationFields,
    batchNumber: { type: String, required: true, unique: true },
    // "staff" (a bakery sales person), "wholesale" (a wholesale customer), or "driver"
    // (a name typed in, on batches sent before staff were used)
    recipientType: { type: String, enum: ["staff", "wholesale", "driver"], default: "staff" },
    staffId: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    customerId: { type: Schema.Types.ObjectId, ref: "Customer", default: null },
    // Who took it: the staff member's or customer's name
    customerName: { type: String, required: true, trim: true },
    customerPhone: { type: String, default: "", trim: true },
    items: { type: [BatchItemSchema], default: [] },
    status: { type: String, enum: ["out", "closed", "cancelled"], default: "out", index: true },
    valueOut: { type: Number, default: 0 },
    valueReturned: { type: Number, default: 0 },
    valueSold: { type: Number, default: 0 },
    notes: { type: String, default: "" },
    sentBy: { type: PersonSchema, default: () => ({}) },
    sentAt: { type: Date, default: Date.now },
    sentTillId: { type: Schema.Types.ObjectId, default: null },
    closedBy: { type: PersonSchema, default: () => ({}) },
    closedAt: { type: Date, default: null },
    cancelledBy: { type: PersonSchema, default: () => ({}) },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: "" },
    // The sale saved for the bread that was sold
    transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    clientRequestId: { type: String, default: undefined },
    // Where the batch was recorded: "pos" (till) or "admin"
    source: { type: String, default: "pos" },
  },
  { timestamps: true }
);
BakeryBatchSchema.index({ clientRequestId: 1 }, { unique: true, sparse: true });
BakeryBatchSchema.index({ locationId: 1, dayKey: 1 });
BakeryBatchSchema.index({ "items.productionId": 1 });
BakeryBatchSchema.index({ staffId: 1, sentAt: -1 });

const BakeryLossSchema = new Schema(
  {
    ...LocationFields,
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, default: "" },
    qty: { type: Number, required: true, min: 0.0001 },
    unitCost: { type: Number, default: 0 },
    value: { type: Number, default: 0 },
    reason: { type: String, enum: ["Damaged", "Stale / expired", "Burnt", "Other"], default: "Damaged" },
    // The baking batch the bread came from, when known
    productionId: { type: Schema.Types.ObjectId, ref: "BakeryProduction", default: null },
    productionNumber: { type: String, default: "" },
    notes: { type: String, default: "" },
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", index: true },
    recordedBy: { type: PersonSchema, default: () => ({}) },
    reviewedBy: { type: PersonSchema, default: () => ({}) },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, default: "" },
    stockMovementId: { type: Schema.Types.ObjectId, ref: "StockMovement", default: null },
    clientRequestId: { type: String, default: undefined },
  },
  { timestamps: true }
);
BakeryLossSchema.index({ clientRequestId: 1 }, { unique: true, sparse: true });
BakeryLossSchema.index({ locationId: 1, dayKey: 1 });
BakeryLossSchema.index({ productionId: 1 });

export const BakeryProduction =
  models.BakeryProduction || mongoose.model("BakeryProduction", BakeryProductionSchema);
export const BakeryBatch = models.BakeryBatch || mongoose.model("BakeryBatch", BakeryBatchSchema);
export const BakeryLoss = models.BakeryLoss || mongoose.model("BakeryLoss", BakeryLossSchema);

export const BAKERY_LOSS_REASONS = ["Damaged", "Stale / expired", "Burnt", "Other"];
