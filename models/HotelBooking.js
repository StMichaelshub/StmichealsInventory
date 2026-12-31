import mongoose from "mongoose";

// What a till took for the stay (the Hotel desk there puts it here). Keep in step with src/models/Hotel.js in the tills.
const TillSaleSchema = new mongoose.Schema(
  {
    saleId: { type: String, required: true },
    // Whole nights this paid for; 0 for a part payment that isn't a whole night
    nights: { type: Number, default: 0 },
    // How much of the stay's price it settles, before any discount. Older entries only have nights.
    value: Number,
    // The money taken
    amount: { type: Number, default: 0 },
    at: { type: Date, default: null },
    staffName: { type: String, default: "" },
    onCredit: { type: Boolean, default: false },
  },
  { _id: false }
);

const HotelBookingSchema = new mongoose.Schema(
  {
    siteKey: {
      type: String,
      default: "hotel",
    },
    roomProduct: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
    },
    roomName: {
      type: String,
      trim: true,
      default: "",
    },
    guestName: {
      type: String,
      required: true,
      trim: true,
    },
    // The website always asks for one; a booking taken by phone or at the desk may have none
    email: {
      type: String,
      default: "",
      trim: true,
      lowercase: true,
    },
    // A guest who walked in at the till may not have given one
    phone: {
      type: String,
      default: "",
      trim: true,
    },
    checkInDate: {
      type: Date,
      required: true,
    },
    checkOutDate: {
      type: Date,
      required: true,
    },
    roomRate: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    nights: {
      type: Number,
      required: true,
      min: 1,
    },
    adults: {
      type: Number,
      default: 1,
      min: 1,
    },
    children: {
      type: Number,
      default: 0,
      min: 0,
    },
    preferredArrivalTime: {
      type: String,
      trim: true,
      default: "",
    },
    specialRequests: {
      type: String,
      trim: true,
      default: "",
    },
    status: {
      type: String,
      enum: ["requested", "confirmed", "cancelled", "completed"],
      default: "requested",
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    transactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Transaction",
      default: null,
    },
    // "till" when the Hotel till made it; walkIn when the guest came without a reservation
    source: { type: String, enum: ["", "till"], default: "" },
    walkIn: { type: Boolean, default: false },
    arrivedAt: { type: Date, default: null },
    tillSales: { type: [TillSaleSchema], default: undefined },
    // Kept by the tills
    createdFromSale: { type: String, default: "" },
    cancelledBySale: { type: Boolean, default: false },
    datesChanged: { type: Boolean, default: false },
    // Why the guest left with a balance not paid, and who allowed it
    unpaidReason: { type: String, default: "", trim: true },
  },
  { timestamps: true }
);

export default mongoose.models.HotelBooking || mongoose.model("HotelBooking", HotelBookingSchema);
