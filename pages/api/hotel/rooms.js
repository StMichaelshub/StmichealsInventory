/**
 * /api/hotel/rooms
 * GET   every room and flat: price, state now, who has it, what they owe, and its next reservations.
 * POST  { roomId, action, ... }
 *         "check-in"        guestName, guestPhone, checkOutDate, notes, or bookingId of a confirmed stay
 *         "reserve"         the same, for a guest who hasn't arrived
 *         "check-out"       frees the room. Refused while the guest has a balance to pay, unless an admin
 *                           gives an unpaidReason
 *         "check-out-time"  time "HH:MM", when guests leave. Admins only
 *         "create"          adds a room: name, price, description, images, properties, flatRooms
 * PUT   { roomId, name, price, description, images, properties, flatRooms }   changes a room's details
 *
 * Adding and changing rooms needs the Hotel Products permission, like it does there.
 *
 * The room's state is kept on the product (roomStatus, currentBooking), where the tills and the
 * website read it. Every guest has a stay (HotelBooking), which the room points to.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware, isAdmin, isStaff, userHasPermission } from "@/lib/auth-middleware";
import {
  atomically,
  daysBetween,
  describeRoom,
  findConflict,
  findRooms,
  flatsAmong,
  freeRoomsOf,
  getHotelLocation,
  isClockTime,
  isDateKey,
  isFlat,
  isFor,
  leavingEarly,
  lockRoom,
  money,
  setCheckOutTime,
  stayDate,
  stayKey,
  stayMoney,
  takeRoom,
  text,
} from "@/lib/hotel";
import { formatCurrency } from "@/lib/format";
import { getTodayDateKey } from "@/lib/dateFilter";
import { removeImagesIfUnused, removedImageUrls } from "@/lib/imageCleanup";
import { createRoom, updateRoom } from "@/lib/roomDetails";
import HotelBooking from "@/models/HotelBooking";
import Product from "@/models/Product";

const refuse = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};

const nextStay = (booking) => ({
  _id: String(booking._id),
  roomId: booking.roomProduct ? String(booking.roomProduct) : "",
  roomName: booking.roomName || "",
  guestName: booking.guestName,
  phone: booking.phone,
  status: booking.status,
  checkIn: stayKey(booking.checkInDate),
  checkOut: stayKey(booking.checkOutDate),
  ...stayMoney(booking),
});

async function listRooms(req, res) {
  const today = getTodayDateKey();
  const [location, rooms, bookings] = await Promise.all([
    getHotelLocation(),
    findRooms(),
    HotelBooking.find({ status: { $in: ["requested", "confirmed"] }, checkOutDate: { $gte: stayDate(today) } })
      .sort({ checkInDate: 1 })
      .lean(),
  ]);
  const { insideOf, flatOf } = flatsAmong(rooms);
  const described = new Map(rooms.map((room) => [room, describeRoom(room)]));
  // A guest still in a room after their last day isn't in the bookings above
  const inRooms = [...described.values()].map((room) => room.booking?.bookingId).filter((id) => mongoose.Types.ObjectId.isValid(String(id || "")));
  const known = new Set(bookings.map((booking) => String(booking._id)));
  const late = inRooms.filter((id) => !known.has(id));
  const found = new Map([...bookings, ...(late.length ? await HotelBooking.find({ _id: { $in: late } }).lean() : [])].map((booking) => [String(booking._id), booking]));
  const named = (room) => ({ _id: String(room._id), name: room.name });
  const withRooms = new Set(inRooms);

  return res.status(200).json({
    success: true,
    today,
    checkOutTime: location?.checkOutTime,
    isAdmin: isAdmin(req),
    rooms: rooms.map((room) => {
      const state = described.get(room);
      const flat = flatOf(room);
      const inside = insideOf(room);
      const stay = found.get(state.booking?.bookingId || "");
      const staysOf = (some) => bookings.filter((booking) => some.some((one) => isFor(booking, one))).map(nextStay);
      return {
        ...state,
        description: room.description || "",
        images: (room.images || []).map(({ full, thumb }) => ({ full, thumb })),
        properties: room.properties || [],
        isFlat: isFlat(room),
        inside: inside.map(named),
        flat: flat ? named(flat) : null,
        // The guest in the room now; with the flat when they have the whole of it
        stay: stay ? { ...nextStay(stay), ...stayMoney(stay, room.salePriceIncTax) } : null,
        // What they would have to pay if they left now
        leaving: stay ? stayMoney({ ...stay, ...leavingEarly(stay, today, room.salePriceIncTax) }, room.salePriceIncTax) : null,
        takenWithFlat: Boolean(flat && stay && isFor(stay, flat)),
        takenInside: state.status === "available" ? inside.filter((one) => described.get(one).status !== "available").map((one) => one.name) : [],
        upcoming: staysOf([room]),
        // Of its flat, or of the rooms inside it: they can't overlap with this room's. hasRoom: not a next guest, they have the room now
        related: staysOf([...inside, flat].filter(Boolean)).map((next) => ({ ...next, hasRoom: withRooms.has(next._id) })),
      };
    }),
    withoutRoom: bookings.filter((booking) => !rooms.some((room) => isFor(booking, room))).map(nextStay),
  });
}

const canManageRooms = (req) => ["hotel.products", "manage.products"].some((permission) => userHasPermission(req.user, permission));

async function saveRoomDetails(req, res) {
  if (!canManageRooms(req)) refuse("Only an admin, or someone with the Hotel Products permission, can add or change rooms.", 403);

  if (req.method === "POST") {
    const room = await createRoom(req.body);
    return res.status(201).json({ success: true, message: `${room.name} is added.`, room: describeRoom(room) });
  }

  const { roomId } = req.body || {};
  const before = mongoose.Types.ObjectId.isValid(String(roomId || ""))
    ? await Product.findOne({ _id: roomId, productType: "room", isArchived: { $ne: true } }).lean()
    : null;
  if (!before) refuse("That room wasn't found.", 404);
  const room = await updateRoom(before, req.body);
  // Pictures taken off the room leave the bucket, once the room no longer has them
  await removeImagesIfUnused(removedImageUrls(before.images, room.images), { label: "Room edit" });
  return res.status(200).json({ success: true, message: `${room.name} is saved.`, room: describeRoom(room) });
}

async function saveCheckOutTime(req, res) {
  if (!isAdmin(req)) refuse("Only an admin can change the check-out time.", 403);
  const { time } = req.body;
  if (!isClockTime(time)) refuse("Choose a time.");
  await setCheckOutTime(time);
  return res.status(200).json({ success: true, message: "The check-out time is saved. The tills use it too." });
}

/** The guest leaves, or the room is no longer held for one. Answers with what to tell the staff, as giveRoom() does. */
async function checkOut(room, req, session) {
  const state = describeRoom(room);
  if (state.status === "available") refuse(`${room.name} is already free.`, 409);
  const id = state.booking?.bookingId || "";
  const stay = mongoose.Types.ObjectId.isValid(id) ? await HotelBooking.findById(id).session(session).lean() : null;
  // A room given with its whole flat is freed with it
  const flat = room.flat && stay && isFor(stay, room.flat) ? room.flat : null;
  const free = async () => {
    if (stay) await freeRoomsOf(stay._id, session);
    else await Product.updateOne({ _id: room._id }, { $set: { roomStatus: "available", currentBooking: null } }, { session });
  };
  const freed = `${(flat || room).name} is free again.`;

  if (state.status !== "occupied" || stay?.status !== "confirmed") {
    await free();
    return freed;
  }
  const { salePriceIncTax } = flat || room;
  const early = leavingEarly(stay, getTodayDateKey(), salePriceIncTax);
  const owed = stayMoney({ ...stay, ...early }, salePriceIncTax);
  const reason = text(req.body?.unpaidReason, 300);
  if (owed.owes && !(reason && isAdmin(req))) {
    refuse(`${stay.guestName} still has ${formatCurrency(owed.due)} to pay. Take it at the till, or record it here, then check them out.`, 409);
  }
  await free();
  await HotelBooking.updateOne(
    { _id: stay._id },
    {
      $set: {
        status: "completed",
        completedAt: new Date(),
        arrivedAt: stay.arrivedAt || new Date(),
        ...early,
        ...(owed.owes || early.nights ? { roomRate: owed.rate, totalAmount: money(owed.paid + owed.due) } : {}),
        ...(owed.owes ? { unpaidReason: `${reason} (${req.user?.name || "Admin"})` } : {}),
      },
    },
    { session }
  );
  return owed.owes ? `${freed} ${formatCurrency(owed.due)} was not paid.` : `${freed} The stay is paid.`;
}

/** Takes a guest into a room, or holds it for them: from a reservation, or someone new. */
async function giveRoom(room, req, session) {
  const { action, bookingId } = req.body;
  const today = getTodayDateKey();
  const arrived = action === "check-in";
  const roomStatus = arrived ? "occupied" : "reserved";
  const state = describeRoom(room);
  const findStay = (id) => (mongoose.Types.ObjectId.isValid(String(id || "")) ? HotelBooking.findById(id).session(session).lean() : null);

  let stay;
  if (arrived && state.status === "reserved" && !bookingId && !req.body.guestName) {
    // The guest it is already held for has arrived
    stay = await findStay(state.booking?.bookingId);
    if (!stay) {
      await Product.updateOne({ _id: room._id }, { $set: { roomStatus, "currentBooking.checkInAt": new Date(), "currentBooking.updatedAt": new Date() } }, { session });
      return `${state.booking?.guestName || "The guest"} is checked in to ${room.name}.`;
    }
    // They have the whole flat this room is in
    if (room.flat && isFor(stay, room.flat)) room = await lockRoom(room.flat._id, session);
  } else if (bookingId) {
    stay = await findStay(bookingId);
    if (stay?.status !== "confirmed") refuse("Confirm the reservation first.", 409);
    if (!isFor(stay, room) && stay.roomProduct) refuse("That reservation is for another room.", 409);
    if (stayKey(stay.checkOutDate) <= today) refuse("That stay's check-out date has passed. Change its dates first.", 409);
  } else {
    const guestName = text(req.body.guestName) || refuse("Enter the guest's name.");
    const checkOut = req.body.checkOutDate;
    if (!isDateKey(checkOut) || checkOut <= today) refuse("Choose a check-out date after today.");
    const nights = daysBetween(today, checkOut);
    const rate = money(room.salePriceIncTax);
    [stay] = await HotelBooking.create(
      [
        {
          guestName,
          phone: text(req.body.guestPhone, 40),
          specialRequests: text(req.body.notes, 1000),
          roomProduct: room._id,
          roomName: room.name,
          checkInDate: stayDate(today),
          checkOutDate: stayDate(checkOut),
          nights,
          roomRate: rate,
          totalAmount: money(rate * nights),
          status: "confirmed",
          walkIn: true,
        },
      ],
      { session }
    );
    stay = stay.toObject();
  }

  const conflict = await findConflict(room, today, stayKey(stay.checkOutDate), { exceptId: stay._id, session });
  if (conflict) refuse(conflict, 409);
  const changes = { roomProduct: room._id, roomName: room.name, ...(arrived ? { arrivedAt: stay.arrivedAt || new Date() } : {}) };
  await HotelBooking.updateOne({ _id: stay._id }, { $set: changes }, { session });
  if (!(await takeRoom(room, { ...stay, ...changes }, roomStatus, session))) refuse("The room has just been changed. Refresh and try again.", 409);
  return `${stay.guestName} ${arrived ? "is checked in to" : "has"} ${room.name}${arrived ? "" : " reserved"}.`;
}

async function changeRoom(req, session) {
  const { roomId, action } = req.body || {};
  const room = mongoose.Types.ObjectId.isValid(String(roomId || "")) ? await lockRoom(roomId, session) : refuse("Choose a room.");
  if (!room) refuse("That room wasn't found.", 404);
  if (action === "check-out") return checkOut(room, req, session);
  if (["check-in", "reserve"].includes(action)) return giveRoom(room, req, session);
  return refuse("Unknown action.");
}

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (!isStaff(req)) return res.status(403).json({ success: false, message: "Your account can only look at things." });

  try {
    await mongooseConnect();
    if (req.method === "GET") return await listRooms(req, res);
    if (req.method === "PUT" || (req.method === "POST" && req.body?.action === "create")) return await saveRoomDetails(req, res);
    if (req.method === "POST" && req.body?.action === "check-out-time") return await saveCheckOutTime(req, res);
    if (req.method === "POST") {
      const message = await atomically((session) => changeRoom(req, session));
      return res.status(200).json({ success: true, message });
    }
    return res.status(405).json({ success: false, message: "Method not allowed" });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error("Hotel rooms error:", error);
    return res.status(500).json({ success: false, message: "The rooms could not be loaded or changed. Please try again." });
  }
}
