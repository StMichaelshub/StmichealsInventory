// models/StockMovement.js
import mongoose, { Schema, models } from "mongoose";

const StockMovementSchema = new Schema(
  {
    transRef: { 
      type: String, 
      required: true,
      unique: true,
      index: true 
    },

    fromLocationId: { 
      type: Schema.Types.ObjectId,
      ref: "Store.locations",
    },

    vendorName: {
      type: String,
      trim: true,
      default: "",
    },

    toLocationId: { 
      type: Schema.Types.ObjectId,
      ref: "Store.locations",
    },

    staffId: { 
      type: Schema.Types.ObjectId, 
      ref: "Staff" 
    },

    reason: { 
      type: String, 
      required: true,
      enum: ["Restock", "Transfer", "Return", "Adjustment", "Operational Loss"],
    },

    status: {
      type: String,
      enum: ["Pending", "Sent", "Received"],
      default: "Received",
      index: true
    },

    totalCostPrice: { 
      type: Number, 
      default: 0 
    },
    
    barcode: {
      type: String,
      index: true
    },

    dateSent: {
      type: Date,
      default: Date.now,
      index: true
    },
    
    dateReceived: Date,

    products: [
      {
        productId: { 
          type: Schema.Types.ObjectId, 
          ref: "Product" 
        },
        // In packs for pack products; single units restocked from a pack are stored
        // as a fraction of a pack (6 bottles of a 12-pack = 0.5).
        quantity: {
          type: Number,
          required: true,
          validate: {
            validator: (value) => Number.isFinite(value) && value > 0,
            message: "Quantity must be more than zero",
          },
        },
        expiryDate: {
          type: Date,
          default: null
        },
        costPrice: Number,
        notes: String,
      },
    ],

    notes: String,

    // Id sent by the page that submitted this movement, so a double submit
    // (double-click, retry) creates it only once.
    clientRequestId: { type: String, default: undefined },
    
    approvedBy: { 
      type: Schema.Types.ObjectId, 
      ref: "Staff" 
    },
    
    approvalDate: Date,
  },
  { timestamps: true }
);

// Indexes for common queries and performance
StockMovementSchema.index({ createdAt: -1 }); // For sorting by newest
StockMovementSchema.index({ clientRequestId: 1 }, { unique: true, sparse: true });
StockMovementSchema.index({ dateSent: -1, status: 1 });
StockMovementSchema.index({ fromLocationId: 1, toLocationId: 1 });
StockMovementSchema.index({ reason: 1 });
StockMovementSchema.index({ 'products.expiryDate': 1 }); // For expiry queries
StockMovementSchema.index({ status: 1, createdAt: -1 }); // For filtered lists

export default models.StockMovement || 
  mongoose.model("StockMovement", StockMovementSchema);

export const StockMovement = 
  models.StockMovement || mongoose.model("StockMovement", StockMovementSchema);
