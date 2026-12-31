/**
 * Server helpers for the Hotel section: its location and rooms, room stays, and its sales.
 *
 * A flat is a room product that lists the rooms inside it (flatRooms). A guest who takes the flat takes
 * every room in it: they all carry the same stay. One of its rooms can be let on its own, and then the
 * whole flat can't be until that guest leaves. The tills follow the same rules (src/lib/hotelStays.js there).
 */
import mongoose from "mongoose";
import HotelBooking from "@/models/HotelBooking";
import Product from "@/models/Product";
import Store from "@/models/Store";
import { pickScopeLocation } from "@/lib/locationScope";
import { getDateKey } from "@/lib/dateFilter";

export const ROOM_STATUSES = ["available", "reserved", "occupied"];
export const STAY_STATUSES = ["requested", "confirmed", "cancelled", "completed"];
// A room taken by a reservation carries this as its source, like the sale of a completed stay does
export const BOOKING_SOURCE_PREFIX = "hotel-booking:";

const DAY_MS = 86400000;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
// When guests leave, unless an admin sets another time: HH:MM, Lagos time
const DEFAULT_CHECK_OUT_TIME = "12:00";
export const isClockTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""));

export const text = (value, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "");
export const money = (value) => Math.round((Number(value) || 0) * 100) / 100;
export const isDateKey = (value) => DATE_KEY.test(String(value || "")) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));
export const shiftDay = (key, days) => new Date(Date.parse(`${key}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);

/** Reservations hold their dates as midnight UTC, as the website saves them. */
export const stayDate = (key) => new Date(`${key}T00:00:00.000Z`);
export const stayKey = (date) => (date ? new Date(date).toISOString().slice(0, 10) : "");
export const checkOutAt = (key, time = DEFAULT_CHECK_OUT_TIME) => new Date(`${key}T${time}:00.000+01:00`);

/**
 * What a stay comes to: its price (charge), how much of that the tills have settled, the balance (due,
 * in whole naira) and the money they took (paid, less than settled after a discount). Those sales are in
 * the till's own figures already. owes: something is left to pay, also when the room has no price yet.
 * Same sums as stayMoney() in the tills.
 */
export function stayMoney(stay, roomPrice = 0) {
  const nights = Math.max(1, Math.round(Number(stay.nights) || 1));
  const rate = money(Number(stay.roomRate) || Number(stay.totalAmount || 0) / nights || roomPrice);
  const sales = stay.tillSales || [];
  const total = (figure) => money(sales.reduce((sum, sale) => sum + (Number(figure(sale)) || 0), 0));
  const charge = money(nights * rate);
  const settled = total((sale) => sale.value ?? sale.nights * rate);
  const due = Math.max(0, Math.round(charge - settled));
  return { nights, rate, charge, settled, due, owes: rate > 0 ? due > 0 : total((sale) => sale.nights) < nights, paid: total((sale) => sale.amount) };
}

/**
 * What changes on the stay of a guest who leaves today, before their last day: they pay only for the
 * nights stayed, one at least. Nothing changes on or after the last day. Same rule as the tills.
 */
export function leavingEarly(stay, today, roomPrice = 0) {
  if (stayKey(stay.checkOutDate) <= today) return {};
  const checkIn = stayKey(stay.checkInDate);
  const nights = Math.max(1, daysBetween(checkIn, today));
  return { nights, checkOutDate: stayDate(shiftDay(checkIn, nights)), roomRate: stayMoney(stay, roomPrice).rate };
}

export async function getHotelLocation() {
  const store = await Store.findOne({ "locations.0": { $exists: true } })
    .select("locations._id locations.name locations.publicSite locations.checkOutTime")
    .lean();
  const location = pickScopeLocation(store?.locations, "hotel");
  if (!location) return null;
  return { _id: location._id, name: location.name, checkOutTime: isClockTime(location.checkOutTime) ? location.checkOutTime : DEFAULT_CHECK_OUT_TIME };
}

/** Every room and flat, archived ones left out. */
export const findRooms = () =>
  Product.find({ productType: "room", isArchived: { $ne: true } })
    .select("name description salePriceIncTax roomStatus currentBooking images properties category locations flatRooms")
    .sort({ name: 1 })
    .collation({ locale: "en", numericOrdering: true })
    .lean();

export const isFlat = (room) => Boolean(room?.flatRooms?.length);

/** Which rooms are in which flat: insideOf(flat) and flatOf(room). rooms: from findRooms(). */
export function flatsAmong(rooms) {
  const byId = new Map(rooms.map((room) => [String(room._id), room]));
  const insideOf = (flat) => (flat.flatRooms || []).map((id) => byId.get(String(id))).filter(Boolean);
  const flats = new Map(rooms.flatMap((flat) => insideOf(flat).map((room) => [String(room._id), flat])));
  return { insideOf, flatOf: (room) => flats.get(String(room._id)) || null };
}

/**
 * A room's state now. The tills free a room once its check-out time has passed, but only when one of
 * them next loads its products, so a stay that is over counts as over here straight away.
 */
export function describeRoom(room, now = new Date()) {
  const saved = ROOM_STATUSES.includes(room.roomStatus) ? room.roomStatus : "available";
  const booking = saved === "available" ? null : room.currentBooking || null;
  const overdue = Boolean(booking?.checkOutAt && new Date(booking.checkOutAt) <= now);
  const source = String(booking?.sourceTransactionId || "");
  return {
    _id: String(room._id),
    name: room.name,
    rate: money(room.salePriceIncTax),
    image: room.images?.[0]?.thumb || room.images?.[0]?.full || "",
    status: saved,
    overdue,
    booking: booking
      ? {
          guestName: booking.guestName || "",
          guestPhone: booking.guestPhone || "",
          checkInAt: booking.checkInAt || null,
          checkOutAt: booking.checkOutAt || null,
          notes: booking.notes || "",
          bookingId: source.startsWith(BOOKING_SOURCE_PREFIX) ? source.slice(BOOKING_SOURCE_PREFIX.length) : "",
          soldOnTill: Boolean(source) && !source.startsWith(BOOKING_SOURCE_PREFIX),
        }
      : null,
  };
}

/** The nights (date keys) of a stay that fall inside from..to. The day of leaving isn't a night. */
export function nightsWithin(checkInKey, checkOutKey, from, to) {
  if (!isDateKey(checkInKey) || !isDateKey(checkOutKey)) return [];
  const nights = [];
  const first = checkInKey > from ? checkInKey : from;
  for (let key = first; key < checkOutKey && key <= to; key = shiftDay(key, 1)) nights.push(key);
  return nights;
}

/** The dates of a room sold on a till, from what was entered there, else one night from the sale. */
export function soldStayKeys(item, soldAt) {
  const details = item?.reservationDetails || {};
  const checkIn = getDateKey(details.checkInAt) || getDateKey(soldAt);
  const checkOut = getDateKey(details.checkOutAt);
  return { checkIn, checkOut: checkOut && checkOut > checkIn ? checkOut : shiftDay(checkIn, 1) };
}

/** What a sale line came to after its own discounts. */
export function lineValue(item) {
  if (item?.netTotal !== undefined && item?.netTotal !== null) return Number(item.netTotal) || 0;
  const qty = Number(item?.qty ?? item?.quantity ?? 0) || 0;
  return qty * (Number(item?.price ?? item?.salePriceIncTax ?? 0) || 0);
}

/** "Thu 31 Dec" */
const day = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const LIVE_ROOM = { productType: "room", isArchived: { $ne: true } };
const TAKEN = ["reserved", "occupied"];

/** A stay's room: the one it is linked to, else (older website bookings) the one with its name. */
export const isFor = (stay, room) =>
  stay.roomProduct ? String(stay.roomProduct) === String(room._id) : String(stay.roomName || "").trim().toLowerCase() === room.name.trim().toLowerCase();

/** A room with the rooms inside it when it is a flat (inside), and the flat it is in when it is in one (flat). */
export async function withFlat(room, session = null) {
  if (!room) return null;
  const [inside, flat] = isFlat(room)
    ? [await Product.find({ ...LIVE_ROOM, _id: { $in: room.flatRooms } }).sort({ name: 1 }).session(session).lean(), null]
    : [[], await Product.findOne({ ...LIVE_ROOM, flatRooms: room._id }).session(session).lean()];
  return { ...room, inside, flat };
}

/**
 * Why a room can't be booked for these dates (keys), or "" when it can. A flat needs all its rooms, and a
 * room needs nobody to have its whole flat. room: from withFlat() or lockRoom(). exceptId: a stay that
 * doesn't count, because it is the one being booked.
 */
export async function findConflict(room, from, to, { exceptId, session = null } = {}) {
  const needed = [room.flat, room, ...room.inside].filter(Boolean);
  const nameOf = (one) => (room.inside.includes(one) ? `${one.name} in ${room.name}` : one.name);
  const stays = await HotelBooking.find({
    status: "confirmed",
    checkInDate: { $lt: stayDate(to) },
    checkOutDate: { $gt: stayDate(from) },
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
  })
    .select("roomProduct roomName guestName checkInDate checkOutDate")
    .session(session)
    .lean();
  for (const one of needed) {
    const clash = stays.find((stay) => isFor(stay, one));
    if (clash) return `${nameOf(one)} is already booked for ${clash.guestName || "another guest"} from ${day(stayKey(clash.checkInDate))} to ${day(stayKey(clash.checkOutDate))}.`;
  }
  for (const one of needed) {
    const { booking } = describeRoom(one);
    if (!booking || (exceptId && booking.bookingId === String(exceptId))) continue;
    // Whoever is in it now still is, whatever their dates say, until they are checked out
    const until = getDateKey(booking.checkOutAt);
    const now = from <= getDateKey(new Date());
    if (now || !until || until > from) return `${nameOf(one)} is taken by ${booking.guestName || "a guest"}${until ? ` until ${day(until)}` : ""}.${now ? " Check them out first." : ""}`;
  }
  return "";
}

/** Runs work on rooms inside a database transaction. */
export async function atomically(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * The room as it is now, with its flat or the rooms inside it, held until the work is done, so the same
 * room, or a flat and one of its rooms, can't be given to two guests at once. Null when there's no such room.
 */
export async function lockRoom(roomId, session) {
  const hold = (which) => Product.findOneAndUpdate({ ...LIVE_ROOM, ...which }, { $set: { quantity: 0 } }, { new: true, session }).lean();
  await hold({ flatRooms: roomId });
  return withFlat(await hold({ _id: roomId }), session);
}

/**
 * Puts a stay in its room, and in every room inside it when it is a flat. False when someone else has any
 * of them; nothing is changed then.
 */
export async function takeRoom(room, stay, roomStatus, session) {
  const source = `${BOOKING_SOURCE_PREFIX}${stay._id}`;
  const ids = [room, ...room.inside].map((one) => one._id);
  const theirs = { _id: { $in: ids }, $or: [{ roomStatus: { $nin: TAKEN } }, { "currentBooking.sourceTransactionId": source }] };
  if ((await Product.countDocuments(theirs).session(session)) < ids.length) return false;
  const time = (await getHotelLocation())?.checkOutTime;
  const booking = {
    guestName: stay.guestName,
    guestPhone: stay.phone || "",
    checkInAt: roomStatus === "occupied" ? stay.arrivedAt || new Date() : stay.checkInDate,
    checkOutAt: checkOutAt(stayKey(stay.checkOutDate), time),
    notes: stay.specialRequests || "",
    sourceTransactionId: source,
    sourceTransactionStatus: stay.status,
    updatedAt: new Date(),
  };
  await Product.updateMany(theirs, { $set: { roomStatus, quantity: 0, currentBooking: booking } }, { session });
  return true;
}

/** Frees the room, or every room of the flat, a stay is in. */
export const freeRoomsOf = (stayId, session = null) =>
  Product.updateMany({ "currentBooking.sourceTransactionId": `${BOOKING_SOURCE_PREFIX}${stayId}` }, { $set: { roomStatus: "available", currentBooking: null } }, { session });

/** Sets the time guests leave by, also for the guests who have rooms now. */
export async function setCheckOutTime(time) {
  const location = await getHotelLocation();
  await Store.updateOne({ "locations._id": location._id }, { $set: { "locations.$.checkOutTime": time } });
  const taken = await Product.find({ productType: "room", roomStatus: { $in: TAKEN }, "currentBooking.checkOutAt": { $ne: null } }).select("currentBooking").lean();
  for (const { _id, currentBooking } of taken) {
    await Product.updateOne(
      { _id, "currentBooking.checkOutAt": currentBooking.checkOutAt },
      { $set: { "currentBooking.checkOutAt": checkOutAt(getDateKey(currentBooking.checkOutAt), time) } }
    );
  }
}
