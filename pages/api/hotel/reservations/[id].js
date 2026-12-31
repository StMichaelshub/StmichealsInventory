import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware, isStaff } from "@/lib/auth-middleware";
import { BOOKING_SOURCE_PREFIX, describeRoom, findConflict, freeRoomsOf, leavingEarly, money, stayKey, stayMoney, withFlat } from "@/lib/hotel";
import { getTodayDateKey } from "@/lib/dateFilter";
import { sendReservationStatusEmail, serializeStayReservation, serializeTableReservation } from "@/lib/hotelReservations";
import HotelBooking from "@/models/HotelBooking";
import HotelTableReservation from "@/models/HotelTableReservation";
import Product from "@/models/Product";
import Transaction from "@/models/Transactions";

const STATUS_OPTIONS = ["requested", "confirmed", "cancelled", "completed"];
const ROOM_FIELDS = "name salePriceIncTax locations roomStatus currentBooking flatRooms";

function normalizeString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function toSafeNumber(value, fallback = 0) {
  const parsedValue = Number(value);
  return Number.isFinite(parsedValue) ? parsedValue : fallback;
}

function normalizeObjectId(value) {
  if (!value) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value.toString === "function") return value.toString().trim();
  return "";
}

function getBookingTransactionExternalId(reservationId) {
  return `${BOOKING_SOURCE_PREFIX}${reservationId}`;
}

function getBookingLocation(product) {
  const productLocations = Array.isArray(product?.locations)
    ? product.locations.map((value) => normalizeString(value)).filter(Boolean)
    : [];

  const hotelLocation = productLocations.find(
    (value) => value.toLowerCase() === "hotel"
  );

  return hotelLocation || productLocations[0] || "Hotel";
}

async function findRoomProduct(reservation) {
  const reservationRoomProductId = normalizeObjectId(reservation?.roomProduct);

  if (reservationRoomProductId && mongoose.Types.ObjectId.isValid(reservationRoomProductId)) {
    const roomProduct = await Product.findById(reservationRoomProductId)
      .select(ROOM_FIELDS)
      .lean();
    if (roomProduct) {
      return roomProduct;
    }
  }

  const reservationRoomName = normalizeString(reservation?.roomName);
  if (!reservationRoomName) {
    return null;
  }

  return Product.findOne({
    name: { $regex: `^${reservationRoomName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
  })
    .select(ROOM_FIELDS)
    .lean();
}

async function resolveStayTransactionSnapshot(reservation) {
  const roomProduct = await findRoomProduct(reservation);
  const nights = Math.max(1, Math.round(toSafeNumber(reservation?.nights, 1)));
  const storedTotalAmount = toSafeNumber(reservation?.totalAmount, 0);
  const storedRoomRate = toSafeNumber(reservation?.roomRate, 0);
  const resolvedRoomRate =
    storedRoomRate > 0
      ? storedRoomRate
      : storedTotalAmount > 0
        ? storedTotalAmount / nights
        : toSafeNumber(roomProduct?.salePriceIncTax, 0);
  const resolvedTotalAmount =
    storedTotalAmount > 0 ? storedTotalAmount : resolvedRoomRate * nights;

  if (!(resolvedRoomRate > 0) || !(resolvedTotalAmount > 0)) {
    return {
      error:
        "This stay booking does not have a room rate yet. Link it to a priced room product before marking it completed.",
    };
  }

  return {
    roomProduct,
    productId: roomProduct?._id || reservation?.roomProduct || null,
    roomName: normalizeString(reservation?.roomName) || roomProduct?.name || "Hotel room stay",
    roomRate: resolvedRoomRate,
    totalAmount: resolvedTotalAmount,
    nights,
    location: getBookingLocation(roomProduct),
  };
}

async function syncStayBookingTransaction({ reservation, status, user }) {
  const externalId = getBookingTransactionExternalId(reservation._id);

  if (status !== "completed") {
    const existingTransaction = await Transaction.findOne({ externalId });

    if (existingTransaction) {
      await Transaction.deleteOne({ _id: existingTransaction._id });
    }

    reservation.transactionId = null;
    reservation.completedAt = null;

    return {
      transactionState: existingTransaction ? "removed" : "skipped",
      transactionId: null,
      transactionTotal: 0,
    };
  }

  // What the tills took is in their sales already, so only the balance is recorded here
  const till = stayMoney(reservation);
  const paidSome = reservation.tillSales?.length > 0;
  reservation.completedAt = reservation.completedAt || new Date();
  if (paidSome && !till.owes) {
    await Transaction.deleteOne({ externalId });
    reservation.transactionId = null;
    return { transactionState: "paid-at-till", transactionId: null, transactionTotal: till.paid };
  }

  const snapshot = await resolveStayTransactionSnapshot(reservation);
  if (snapshot.error) {
    return { error: snapshot.error };
  }
  const amountLeft = paidSome ? till.due : snapshot.totalAmount;
  // By the night when it is whole nights, else as one amount
  const nightsLeft = Math.round(amountLeft / snapshot.roomRate);
  const line = Math.abs(nightsLeft * snapshot.roomRate - amountLeft) < 1 ? { price: snapshot.roomRate, quantity: nightsLeft } : { price: amountLeft, quantity: 1 };

  if (snapshot.roomProduct?._id && (!reservation.roomProduct || String(reservation.roomProduct) !== String(snapshot.roomProduct._id))) {
    reservation.roomProduct = snapshot.roomProduct._id;
  }

  if (!normalizeString(reservation.roomName)) {
    reservation.roomName = snapshot.roomName;
  }

  reservation.roomRate = snapshot.roomRate;
  reservation.totalAmount = till.paid + amountLeft;

  const items = [
    {
      productId: snapshot.productId,
      name: snapshot.roomName,
      salePriceIncTax: line.price,
      price: line.price,
      qty: line.quantity,
      quantity: line.quantity,
    },
  ];

  const transactionPayload = {
    tenderType: "ROOM",
    amountPaid: amountLeft,
    total: amountLeft,
    subtotal: amountLeft,
    tax: 0,
    staff: null,
    staffName: normalizeString(user?.name) || "Hotel Booking",
    location: snapshot.location,
    device: "Hotel Booking",
    tableName: "Room Booking",
    discount: 0,
    discountReason: "",
    customerType: "Hotel Stay",
    customerName: reservation.guestName || "Hotel Guest",
    transactionType: "pos",
    status: "completed",
    change: 0,
    items,
    externalId,
    dedupeKey: externalId,
  };

  const existingTransaction = await Transaction.findOne({ externalId });
  let transaction = existingTransaction;
  let transactionState = "updated";

  if (transaction) {
    transaction.set(transactionPayload);
    await transaction.save();
  } else {
    transaction = await Transaction.create(transactionPayload);
    transactionState = "created";
  }

  reservation.transactionId = transaction._id;

  return {
    transactionState,
    transactionId: String(transaction._id),
    transactionTotal: amountLeft,
  };
}

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;

  if (!isStaff(req)) {
    return res.status(403).json({ error: "Insufficient permissions" });
  }

  if (req.method !== "PUT") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  await mongooseConnect();

  const reservationId = Array.isArray(req.query.id) ? req.query.id[0] : req.query.id;
  const kind = normalizeString(req.body.kind || req.query.kind).toLowerCase();
  const status = normalizeString(req.body.status).toLowerCase();

  if (!reservationId || !mongoose.Types.ObjectId.isValid(reservationId)) {
    return res.status(400).json({ error: "Reservation id is required" });
  }

  if (!["stay", "table"].includes(kind)) {
    return res.status(400).json({ error: "Reservation kind is required" });
  }

  if (!STATUS_OPTIONS.includes(status)) {
    return res.status(400).json({ error: `Invalid status: ${status}` });
  }

  try {
    const Model = kind === "stay" ? HotelBooking : HotelTableReservation;
    const reservation = await Model.findById(reservationId);

    if (!reservation) {
      return res.status(404).json({ error: "Reservation not found" });
    }
    if (kind === "stay" && status === "cancelled" && reservation.tillSales?.length > 0) {
      return res.status(409).json({ error: "This stay was paid for at the till. Refund that sale first, then cancel it." });
    }
    // The room, its flat or a room inside it may have been given to somebody since they asked for it
    if (kind === "stay" && status === "confirmed" && reservation.status !== "confirmed" && stayKey(reservation.checkOutDate) > getTodayDateKey()) {
      const room = await withFlat(await findRoomProduct(reservation));
      const conflict = room && (await findConflict(room, stayKey(reservation.checkInDate), stayKey(reservation.checkOutDate), { exceptId: reservation._id }));
      if (conflict) return res.status(409).json({ error: conflict });
    }

    // The guest is in the room and leaves before their last day
    if (kind === "stay" && status === "completed" && reservation.status === "confirmed") {
      const room = await findRoomProduct(reservation);
      const state = room && describeRoom(room);
      const isInside = reservation.arrivedAt || (state?.status === "occupied" && state.booking?.bookingId === String(reservation._id));
      const early = isInside ? leavingEarly(reservation, getTodayDateKey(), room?.salePriceIncTax) : {};
      if (early.roomRate > 0) {
        reservation.set(early);
        const { paid, due } = stayMoney(reservation);
        reservation.totalAmount = money(paid + due);
      }
    }

    reservation.status = status;
    reservation.cancelledAt = status === "cancelled" ? new Date() : null;

    let transactionResult = {
      transactionState: "skipped",
      transactionId: null,
      transactionTotal: 0,
    };

    if (kind === "stay") {
      transactionResult = await syncStayBookingTransaction({
        reservation,
        status,
        user: req.user,
      });

      if (transactionResult.error) {
        return res.status(400).json({ error: transactionResult.error });
      }
    }

    await reservation.save();

    // The stay is over or off, so a room checked in for it is free again
    if (kind === "stay" && ["completed", "cancelled"].includes(status)) {
      await freeRoomsOf(reservation._id);
    }

    const emailState = ["confirmed", "completed", "cancelled"].includes(status)
      ? await sendReservationStatusEmail({ kind, reservation })
      : "skipped";

    return res.status(200).json({
      ...(kind === "stay"
        ? serializeStayReservation(reservation)
        : serializeTableReservation(reservation)),
      emailState,
      transactionState: transactionResult.transactionState,
      transactionId: transactionResult.transactionId,
      transactionTotal: transactionResult.transactionTotal,
    });
  } catch (error) {
    console.error("Failed to update hotel reservation:", error);
    return res.status(500).json({
      error: "Internal Server Error",
      message: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
}
