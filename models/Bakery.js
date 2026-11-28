/**
 * Bakery records (the bakery works from the Warehouse).
 *
 * - BakeryProduction: a baking batch (BK-YYYYMMDD-NNN). Adds to stock straight
 *   away, so the Warehouse till can sell it as units.
 * - BakeryBatch: bread sent out to a seller (wholesale at cost). Switched off for
 *   now (see BAKERY_BATCH_SALES_ENABLED in lib/bakery.js); kept for the customer
 *   bakery system that comes later.
 * - BakeryLoss: damaged / stale bread. Waits for an admin; stock is only taken
 *   off when an admin approves it.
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
  },
  { _id: false }
);

const BakeryBatchSchema = new Schema(
  {
    ...LocationFields,
    batchNumber: { type: String, required: true, unique: true },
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
    closedBy: { type: PersonSchema, default: () => ({}) },
    closedAt: { type: Date, default: null },
    cancelledBy: { type: PersonSchema, default: () => ({}) },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: "" },
    // The sale saved for the bread that was sold
    transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    clientRequestId: { type: String, default: undefined },
  },
  { timestamps: true }
);
BakeryBatchSchema.index({ clientRequestId: 1 }, { unique: true, sparse: true });
BakeryBatchSchema.index({ locationId: 1, dayKey: 1 });

const BakeryLossSchema = new Schema(
  {
    ...LocationFields,
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, default: "" },
    qty: { type: Number, required: true, min: 0.0001 },
    unitCost: { type: Number, default: 0 },
    value: { type: Number, default: 0 },
    reason: { type: String, enum: ["Damaged", "Stale / expired", "Burnt", "Other"], default: "Damaged" },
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

export const BakeryProduction =
  models.BakeryProduction || mongoose.model("BakeryProduction", BakeryProductionSchema);
export const BakeryBatch = models.BakeryBatch || mongoose.model("BakeryBatch", BakeryBatchSchema);
export const BakeryLoss = models.BakeryLoss || mongoose.model("BakeryLoss", BakeryLossSchema);

export const BAKERY_LOSS_REASONS = ["Damaged", "Stale / expired", "Burnt", "Other"];
