import mongoose, { Schema } from "mongoose";

/**
 * Every product's stock just before separate stock was turned on or off (lib/separateStock), so the
 * change can be checked or put back by hand.
 */
const StockSnapshotSchema = new Schema(
  {
    action: { type: String, enum: ["on", "off"], required: true },
    by: { type: String, default: "" },
    products: [
      {
        _id: false,
        productId: { type: Schema.Types.ObjectId, ref: "Product" },
        name: String,
        quantity: Number,
        stockByLocation: Schema.Types.Mixed,
      },
    ],
  },
  { timestamps: true }
);

export default mongoose.models.StockSnapshot || mongoose.model("StockSnapshot", StockSnapshotSchema);
