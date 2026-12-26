/**
 * Server helpers for the Hotel section: its location and rooms, room stays, and its sales.
 */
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
// Guests leave by noon, Lagos time
const CHECK_OUT_TIME = "T12:00:00.000+01:00";

export const text = (value, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "");
export const money = (value) => Math.round((Number(value) || 0) * 100) / 100;
export const isDateKey = (value) => DATE_KEY.test(String(value || "")) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));
export const shiftDay = (key, days) => new Date(Date.parse(`${key}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);

/** Reservations hold their dates as midnight UTC, as the website saves them. */
export const stayDate = (key) => new Date(`${key}T00:00:00.000Z`);
export const stayKey = (date) => (date ? new Date(date).toISOString().slice(0, 10) : "");
export const checkOutAt = (key) => new Date(`${key}${CHECK_OUT_TIME}`);

/** What the tills took for a stay: { nights, amount }. Those sales are in the till's own figures already. */
export function paidAtTill(stay) {
  const sales = stay?.tillSales || [];
  return {
    nights: sales.reduce((sum, sale) => sum + (Number(sale.nights) || 0), 0),
    amount: money(sales.reduce((sum, sale) => sum + (Number(sale.amount) || 0), 0)),
  };
}

export async function getHotelLocation() {
  const store = await Store.findOne({ "locations.0": { $exists: true } })
    .select("locations._id locations.name locations.publicSite")
    .lean();
  const location = pickScopeLocation(store?.locations, "hotel");
  return location ? { _id: location._id, name: location.name } : null;
}

/** Every room, archived ones left out. */
export const findRooms = () =>
  Product.find({ productType: "room", isArchived: { $ne: true } })
    .select("name description salePriceIncTax roomStatus currentBooking images properties category locations")
    .sort({ name: 1 })
    .collation({ locale: "en", numericOrdering: true })
    .lean();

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

/** Why a room can't be booked for these dates, or "" when it can. */
export function findStayConflict({ checkInKey, checkOutKey, bookings, room }) {
  const clash = bookings.find((booking) => stayKey(booking.checkInDate) < checkOutKey && stayKey(booking.checkOutDate) > checkInKey);
  if (clash) {
    return `${room.name} is already booked for ${clash.guestName || "another guest"} from ${stayKey(clash.checkInDate)} to ${stayKey(clash.checkOutDate)}.`;
  }
  const state = describeRoom(room);
  if (state.booking && !state.overdue) {
    const from = getDateKey(state.booking.checkInAt) || getDateKey(new Date());
    const until = getDateKey(state.booking.checkOutAt);
    if ((!until || until > checkInKey) && from < checkOutKey) {
      return `${room.name} is taken by ${state.booking.guestName || "a guest"}${until ? ` until ${until}` : ""}.`;
    }
  }
  return "";
}
