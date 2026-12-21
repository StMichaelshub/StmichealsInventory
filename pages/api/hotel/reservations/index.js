import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware, isStaff } from "@/lib/auth-middleware";
import HotelBooking from "@/models/HotelBooking";
import { findStayConflict, daysBetween, isDateKey, money, stayDate, text } from "@/lib/hotel";
import { sendReservationStatusEmail, serializeStayReservation, serializeTableReservation } from "@/lib/hotelReservations";
import { getTodayDateKey } from "@/lib/dateFilter";
import HotelTableReservation from "@/models/HotelTableReservation";
import Product from "@/models/Product";

const STATUS_OPTIONS = ["requested", "confirmed", "cancelled", "completed"];

function normalizeString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeInteger(value, fallbackValue) {
  const parsedValue = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsedValue) ? parsedValue : fallbackValue;
}

function buildStayQuery(search, status) {
  const query = {};

  if (status && status !== "all") {
    query.status = status;
  }

  const normalizedSearch = normalizeString(search);
  if (normalizedSearch) {
    const regex = { $regex: normalizedSearch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    const searchClauses = [
      { guestName: regex },
      { email: regex },
      { phone: regex },
      { roomName: regex },
    ];

    if (mongoose.Types.ObjectId.isValid(normalizedSearch)) {
      searchClauses.unshift({ _id: new mongoose.Types.ObjectId(normalizedSearch) });
    }

    query.$or = searchClauses;
  }

  return query;
}

function buildTableQuery(search, status) {
  const query = {};

  if (status && status !== "all") {
    query.status = status;
  }

  const normalizedSearch = normalizeString(search);
  if (normalizedSearch) {
    const regex = { $regex: normalizedSearch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    const searchClauses = [
      { guestName: regex },
      { email: regex },
      { phone: regex },
      { occasion: regex },
      { areaPreference: regex },
    ];

    if (mongoose.Types.ObjectId.isValid(normalizedSearch)) {
      searchClauses.unshift({ _id: new mongoose.Types.ObjectId(normalizedSearch) });
    }

    query.$or = searchClauses;
  }

  return query;
}

function buildSummary(reservations) {
  return reservations.reduce(
    (summary, reservation) => {
      summary.total += 1;
      summary[reservation.kind] += 1;

      if (STATUS_OPTIONS.includes(reservation.status)) {
        summary.byStatus[reservation.status] += 1;
      }

      return summary;
    },
    {
      total: 0,
      stay: 0,
      table: 0,
      byStatus: {
        requested: 0,
        confirmed: 0,
        cancelled: 0,
        completed: 0,
      },
    }
  );
}

const NEW_STATUSES = ["requested", "confirmed"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST: a reservation taken by phone or at the desk.
 * Stay:  { kind: "stay", roomId, checkInDate, checkOutDate, adults, children, roomRate? }
 * Table: { kind: "table", reservationDate, reservationTime, partySize, areaPreference, occasion }
 * Both:  guestName, phone, email (optional), specialRequests, status: "confirmed" | "requested"
 */
async function createReservation(req, res) {
  const body = req.body || {};
  const kind = body.kind === "table" ? "table" : "stay";
  const status = NEW_STATUSES.includes(body.status) ? body.status : "confirmed";
  const today = getTodayDateKey();
  const refuse = (message, code = 400) => res.status(code).json({ error: message });

  const guest = {
    guestName: text(body.guestName),
    phone: text(body.phone, 40),
    email: text(body.email).toLowerCase(),
    specialRequests: text(body.specialRequests, 1000),
    status,
  };
  if (!guest.guestName) return refuse("Enter the guest's name.");
  if (guest.phone.replace(/\D/g, "").length < 7) return refuse("Enter the guest's phone number.");
  if (guest.email && !EMAIL.test(guest.email)) return refuse("That email address doesn't look right. Leave it empty if there isn't one.");

  let reservation;
  if (kind === "table") {
    const partySize = normalizeInteger(body.partySize, 0);
    if (!isDateKey(body.reservationDate) || body.reservationDate < today) return refuse("Choose a date from today on.");
    if (!TIME.test(String(body.reservationTime || ""))) return refuse("Choose a time.");
    if (partySize < 1) return refuse("Enter how many people are coming.");
    reservation = await HotelTableReservation.create({
      ...guest,
      reservationDate: stayDate(body.reservationDate),
      reservationTime: body.reservationTime,
      partySize,
      areaPreference: text(body.areaPreference),
      occasion: text(body.occasion),
    });
  } else {
    const { checkInDate, checkOutDate } = body;
    if (!isDateKey(checkInDate) || !isDateKey(checkOutDate)) return refuse("Choose the check-in and check-out dates.");
    if (checkInDate < today) return refuse("The check-in date has passed.");
    const nights = daysBetween(checkInDate, checkOutDate);
    if (nights < 1) return refuse("Check-out must be after check-in.");

    const room = mongoose.Types.ObjectId.isValid(String(body.roomId || ""))
      ? await Product.findOne({ _id: body.roomId, productType: "room", isArchived: { $ne: true } }).lean()
      : null;
    if (!room) return refuse("Choose a room.");
    const bookings = await HotelBooking.find({
      roomProduct: room._id,
      status: "confirmed",
      checkInDate: { $lt: stayDate(checkOutDate) },
      checkOutDate: { $gt: stayDate(checkInDate) },
    }).lean();
    const conflict = findStayConflict({ checkInKey: checkInDate, checkOutKey: checkOutDate, bookings, room });
    if (conflict) return refuse(conflict, 409);

    // The agreed nightly rate, or the room's price
    const askedRate = Number(body.roomRate);
    const roomRate = money(body.roomRate !== undefined && body.roomRate !== "" && askedRate >= 0 ? askedRate : room.salePriceIncTax);
    reservation = await HotelBooking.create({
      ...guest,
      roomProduct: room._id,
      roomName: room.name,
      checkInDate: stayDate(checkInDate),
      checkOutDate: stayDate(checkOutDate),
      nights,
      roomRate,
      totalAmount: money(roomRate * nights),
      adults: Math.max(1, normalizeInteger(body.adults, 1)),
      children: Math.max(0, normalizeInteger(body.children, 0)),
      preferredArrivalTime: text(body.preferredArrivalTime, 40),
    });
  }

  const emailState = status === "confirmed" ? await sendReservationStatusEmail({ kind, reservation }) : "skipped";
  return res.status(201).json({
    ...(kind === "stay" ? serializeStayReservation(reservation) : serializeTableReservation(reservation)),
    emailState,
  });
}

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;

  if (!isStaff(req)) {
    return res.status(403).json({ error: "Insufficient permissions" });
  }

  if (!["GET", "POST"].includes(req.method)) {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  await mongooseConnect();

  if (req.method === "POST") {
    try {
      return await createReservation(req, res);
    } catch (error) {
      console.error("Failed to add a hotel reservation:", error);
      return res.status(500).json({ error: "The reservation could not be saved. Please try again." });
    }
  }

  const page = Math.max(1, normalizeInteger(req.query.page, 1));
  const limit = Math.min(50, Math.max(1, normalizeInteger(req.query.limit, 12)));
  const search = normalizeString(req.query.search);
  const status = normalizeString(req.query.status).toLowerCase() || "all";
  const kind = normalizeString(req.query.kind).toLowerCase() || "all";

  try {
    const [stays, tables] = await Promise.all([
      kind === "table"
        ? Promise.resolve([])
        : HotelBooking.find(buildStayQuery(search, status)).sort({ createdAt: -1 }).lean(),
      kind === "stay"
        ? Promise.resolve([])
        : HotelTableReservation.find(buildTableQuery(search, status)).sort({ createdAt: -1 }).lean(),
    ]);

    const combinedReservations = [
      ...stays.map(serializeStayReservation),
      ...tables.map(serializeTableReservation),
    ].sort((leftValue, rightValue) => new Date(rightValue.createdAt) - new Date(leftValue.createdAt));

    const total = combinedReservations.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const startIndex = (page - 1) * limit;

    return res.status(200).json({
      reservations: combinedReservations.slice(startIndex, startIndex + limit),
      total,
      totalPages,
      summary: buildSummary(combinedReservations),
    });
  } catch (error) {
    console.error("Failed to fetch hotel reservations:", error);
    return res.status(500).json({
      error: "Internal Server Error",
      message: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
}