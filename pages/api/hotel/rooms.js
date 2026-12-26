/**
 * /api/hotel/rooms
 * GET   every room: price, state now, who has it, and its next reservations.
 * POST  { roomId, action, ... }
 *         "check-in"   guestName, guestPhone, checkOutDate, notes, or bookingId of a confirmed stay
 *         "reserve"    the same, for a guest who hasn't arrived
 *         "check-out"  frees the room
 *         "create"     adds a room: name, price, description, images, properties
 * PUT   { roomId, name, price, description, images, properties }   changes a room's details
 *
 * Adding and changing rooms needs the Hotel Products permission, like it does there.
 *
 * The room's state is kept on the product (roomStatus, currentBooking), where the tills and the
 * website read it.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware, isStaff, userHasPermission } from "@/lib/auth-middleware";
import { BOOKING_SOURCE_PREFIX, checkOutAt, describeRoom, findRooms, findStayConflict, isDateKey, money, paidAtTill, stayDate, stayKey, text } from "@/lib/hotel";
import { getTodayDateKey } from "@/lib/dateFilter";
import { removeImagesIfUnused, removedImageUrls } from "@/lib/imageCleanup";
import { createRoom, updateRoom } from "@/lib/roomDetails";
import HotelBooking from "@/models/HotelBooking";
import Product from "@/models/Product";

const nightsNotPaid = (stay) => Math.max(0, (Number(stay.nights) || 1) - paidAtTill(stay).nights);

/** The guest's stay says they are in, so the tills count them as in the room too. */
const markArrived = (bookingId) =>
  bookingId ? HotelBooking.updateOne({ _id: bookingId, arrivedAt: null }, { $set: { arrivedAt: new Date() } }) : null;

const nextStay = (booking) => ({
  _id: String(booking._id),
  roomId: booking.roomProduct ? String(booking.roomProduct) : "",
  roomName: booking.roomName || "",
  guestName: booking.guestName,
  phone: booking.phone,
  status: booking.status,
  checkIn: stayKey(booking.checkInDate),
  checkOut: stayKey(booking.checkOutDate),
  nights: booking.nights,
  totalAmount: booking.totalAmount || 0,
  rate: booking.roomRate || 0,
  paidAtTill: paidAtTill(booking).amount,
  nightsNotPaid: nightsNotPaid(booking),
});

async function listRooms(res) {
  const today = getTodayDateKey();
  const [rooms, bookings] = await Promise.all([
    findRooms(),
    HotelBooking.find({ status: { $in: ["requested", "confirmed"] }, checkOutDate: { $gte: stayDate(today) } })
      .sort({ checkInDate: 1 })
      .lean(),
  ]);
  const stays = bookings.map(nextStay);
  // Bookings made on the website before a room was linked only carry its name
  const belongsTo = (stay, room) => (stay.roomId ? stay.roomId === room._id : stay.roomName.toLowerCase() === room.name.toLowerCase());
  const described = rooms.map((room) => ({
    ...describeRoom(room),
    description: room.description || "",
    images: (room.images || []).map(({ full, thumb }) => ({ full, thumb })),
    properties: room.properties || [],
  }));
  return res.status(200).json({
    success: true,
    today,
    rooms: described.map((room) => ({ ...room, upcoming: stays.filter((stay) => belongsTo(stay, room)) })),
    withoutRoom: stays.filter((stay) => !described.some((room) => belongsTo(stay, room))),
  });
}

const canManageRooms = (req) => ["hotel.products", "manage.products"].some((permission) => userHasPermission(req.user, permission));

async function saveRoomDetails(req, res) {
  const refuse = (message, code = 400) => res.status(code).json({ success: false, message });
  if (!canManageRooms(req)) return refuse("Only an admin, or someone with the Hotel Products permission, can add or change rooms.", 403);

  if (req.method === "POST") {
    const room = await createRoom(req.body);
    return res.status(201).json({ success: true, message: `${room.name} is added.`, room: describeRoom(room) });
  }

  const { roomId } = req.body || {};
  const before = mongoose.Types.ObjectId.isValid(String(roomId || ""))
    ? await Product.findOne({ _id: roomId, productType: "room", isArchived: { $ne: true } }).lean()
    : null;
  if (!before) return refuse("That room wasn't found.", 404);
  const room = await updateRoom(before, req.body);
  // Pictures taken off the room leave the bucket, once the room no longer has them
  await removeImagesIfUnused(removedImageUrls(before.images, room.images), { label: "Room edit" });
  return res.status(200).json({ success: true, message: `${room.name} is saved.`, room: describeRoom(room) });
}

async function changeRoom(req, res) {
  const { roomId, action, bookingId } = req.body || {};
  const refuse = (message, code = 400) => res.status(code).json({ success: false, message });
  if (!mongoose.Types.ObjectId.isValid(String(roomId || ""))) return refuse("Choose a room.");
  const room = await Product.findOne({ _id: roomId, productType: "room" }).lean();
  if (!room) return refuse("That room wasn't found.", 404);
  const state = describeRoom(room);

  if (action === "check-out") {
    if (state.status === "available") return refuse(`${room.name} is already free.`, 409);
    const stayId = state.status === "occupied" ? state.booking?.bookingId || "" : "";
    const stay = mongoose.Types.ObjectId.isValid(stayId) ? await HotelBooking.findById(stayId).lean() : null;
    await Product.updateOne({ _id: room._id }, { $set: { roomStatus: "available", currentBooking: null } });
    await markArrived(stay?._id);
    // Paid for at the till: nothing left to record, so the stay is finished
    if (stay?.status === "confirmed" && nightsNotPaid(stay) === 0) {
      await HotelBooking.updateOne({ _id: stay._id }, { $set: { status: "completed", completedAt: new Date() } });
      return res.status(200).json({ success: true, message: `${room.name} is free again. The stay was paid for at the till.`, bookingId: "" });
    }
    return res.status(200).json({ success: true, message: `${room.name} is free again.`, bookingId: stay?.status === "confirmed" ? stayId : "" });
  }

  if (!["check-in", "reserve"].includes(action)) return refuse("Unknown action.");
  const today = getTodayDateKey();
  const roomStatus = action === "check-in" ? "occupied" : "reserved";

  // The guest it is already held for has arrived
  if (action === "check-in" && state.status === "reserved" && !state.overdue && !bookingId && !req.body?.guestName) {
    const updated = await Product.updateOne(
      { _id: room._id, roomStatus: "reserved" },
      { $set: { roomStatus, "currentBooking.checkInAt": new Date(), "currentBooking.updatedAt": new Date() } }
    );
    if (!updated.modifiedCount) return refuse("The room has just been changed. Refresh and try again.", 409);
    await markArrived(state.booking?.bookingId);
    return res.status(200).json({ success: true, message: `${state.booking?.guestName || "The guest"} is checked in to ${room.name}.` });
  }
  if (state.status !== "available" && !state.overdue) {
    return refuse(`${room.name} is taken by ${state.booking?.guestName || "a guest"}. Check them out first.`, 409);
  }

  let guest;
  if (bookingId) {
    const booking = mongoose.Types.ObjectId.isValid(String(bookingId)) ? await HotelBooking.findById(bookingId).lean() : null;
    if (!booking || booking.status !== "confirmed") return refuse("Confirm the reservation first.", 409);
    if (booking.roomProduct && String(booking.roomProduct) !== String(room._id)) return refuse("That reservation is for another room.", 409);
    guest = {
      guestName: booking.guestName,
      guestPhone: booking.phone,
      checkOutKey: stayKey(booking.checkOutDate),
      notes: booking.specialRequests || "",
      source: `${BOOKING_SOURCE_PREFIX}${booking._id}`,
      sourceStatus: booking.status,
    };
    if (!booking.roomProduct) await HotelBooking.updateOne({ _id: booking._id }, { $set: { roomProduct: room._id, roomName: room.name } });
  } else {
    guest = {
      guestName: text(req.body?.guestName),
      guestPhone: text(req.body?.guestPhone, 40),
      checkOutKey: req.body?.checkOutDate,
      notes: text(req.body?.notes, 1000),
      source: "",
      sourceStatus: "",
    };
    if (!guest.guestName) return refuse("Enter the guest's name.");
    if (!isDateKey(guest.checkOutKey) || guest.checkOutKey <= today) return refuse("Choose a check-out date after today.");
    const bookings = await HotelBooking.find({
      roomProduct: room._id,
      status: "confirmed",
      checkInDate: { $lt: stayDate(guest.checkOutKey) },
      checkOutDate: { $gt: stayDate(today) },
    }).lean();
    const conflict = findStayConflict({ checkInKey: today, checkOutKey: guest.checkOutKey, bookings, room: { ...room, roomStatus: "available" } });
    if (conflict) return refuse(conflict, 409);
  }
  if (!isDateKey(guest.checkOutKey) || guest.checkOutKey <= today) return refuse("That stay's check-out date has passed. Change its dates first.", 409);

  // Only if nobody took the room since it was read
  const updated = await Product.updateOne(
    { _id: room._id, updatedAt: room.updatedAt },
    {
      $set: {
        roomStatus,
        quantity: 0,
        currentBooking: {
          guestName: guest.guestName,
          guestPhone: guest.guestPhone,
          checkInAt: new Date(),
          checkOutAt: checkOutAt(guest.checkOutKey),
          notes: guest.notes,
          sourceTransactionId: guest.source,
          sourceTransactionStatus: guest.sourceStatus,
          updatedAt: new Date(),
        },
      },
    }
  );
  if (!updated.modifiedCount) return refuse("The room has just been changed. Refresh and try again.", 409);
  if (action === "check-in") await markArrived(bookingId);
  return res.status(200).json({
    success: true,
    message: `${guest.guestName} ${action === "check-in" ? "is checked in to" : "has"} ${room.name}${action === "check-in" ? "" : " reserved"}.`,
  });
}

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (!isStaff(req)) return res.status(403).json({ success: false, message: "Your account can only look at things." });

  try {
    await mongooseConnect();
    if (req.method === "GET") return await listRooms(res);
    if (req.method === "PUT" || (req.method === "POST" && req.body?.action === "create")) return await saveRoomDetails(req, res);
    if (req.method === "POST") return await changeRoom(req, res);
    return res.status(405).json({ success: false, message: "Method not allowed" });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error("Hotel rooms error:", error);
    return res.status(500).json({ success: false, message: "The rooms could not be loaded or changed. Please try again." });
  }
}
