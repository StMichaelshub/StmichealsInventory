/**
 * GET /api/hotel/report?from=YYYY-MM-DD&to=YYYY-MM-DD  (Lagos days, at most a year)
 *
 *   totals    room and other takings, nights sold, occupancy, average room rate, reservations
 *   daily     takings per day (for the chart)
 *   rooms     per room: nights and takings
 *   products  the hotel's food, drinks and other items sold
 *   now       rooms by state, today's arrivals and departures, requests waiting for an answer
 *
 * Hotel takings are: every completed or credit sale at the Hotel location (tills, and completed stays,
 * which are saved as a sale), plus rooms sold from any other till.
 */
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware } from "@/lib/auth-middleware";
import { getLagosDayRange } from "@/lib/bakery";
import { getDateKey, getTodayDateKey } from "@/lib/dateFilter";
import {
  BOOKING_SOURCE_PREFIX,
  daysBetween,
  describeRoom,
  findRooms,
  getHotelLocation,
  isDateKey,
  lineValue,
  money,
  nightsWithin,
  shiftDay,
  soldStayKeys,
  stayDate,
  stayKey,
} from "@/lib/hotel";
import HotelBooking from "@/models/HotelBooking";
import HotelTableReservation from "@/models/HotelTableReservation";
import Transaction from "@/models/Transactions";

const MAX_DAYS = 366;
const ratio = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (req.method !== "GET") return res.status(405).json({ success: false, message: "Method not allowed" });

  try {
    await mongooseConnect();
    const today = getTodayDateKey();
    let to = isDateKey(req.query.to) ? req.query.to : today;
    let from = isDateKey(req.query.from) ? req.query.from : shiftDay(to, -6);
    if (from > to) [from, to] = [to, from];
    if (daysBetween(from, to) >= MAX_DAYS) from = shiftDay(to, -(MAX_DAYS - 1));

    const location = await getHotelLocation();
    if (!location) return res.status(400).json({ success: false, message: "There's no Hotel location. Add one in Setup first." });

    const rooms = await findRooms();
    const roomIds = rooms.map((room) => room._id);
    const roomNames = new Map(rooms.map((room) => [String(room._id), room.name]));
    const inRange = { $gte: getLagosDayRange(from).start, $lte: getLagosDayRange(to).end };

    const [sales, stays, stayCounts, tableCounts, todayStays, waitingStays, waitingTables] = await Promise.all([
      Transaction.find({
        createdAt: inRange,
        status: { $in: ["completed", "credit"] },
        $or: [
          { locationId: location._id },
          { location: location.name },
          { "items.productId": { $in: [...roomIds, ...roomIds.map(String)] } },
          { "items.productType": "room" },
        ],
      })
        .select("createdAt total location locationId items externalId device")
        .lean(),
      HotelBooking.find({
        status: { $in: ["confirmed", "completed"] },
        checkInDate: { $lte: stayDate(to) },
        checkOutDate: { $gt: stayDate(from) },
      })
        .select("roomProduct roomName checkInDate checkOutDate status")
        .lean(),
      HotelBooking.aggregate([{ $match: { createdAt: inRange } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
      HotelTableReservation.aggregate([{ $match: { createdAt: inRange } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
      HotelBooking.find({
        status: "confirmed",
        $or: [{ checkInDate: stayDate(today) }, { checkOutDate: stayDate(today) }],
      })
        .select("guestName phone roomName checkInDate checkOutDate")
        .lean(),
      HotelBooking.countDocuments({ status: "requested" }),
      HotelTableReservation.countDocuments({ status: "requested" }),
    ]);

    const days = new Map();
    for (let index = 0; index <= daysBetween(from, to); index += 1) {
      const key = shiftDay(from, index);
      days.set(key, { dayKey: key, roomRevenue: 0, otherRevenue: 0, nights: 0 });
    }
    const roomRows = new Map(
      rooms.map((room) => [String(room._id), { roomId: String(room._id), name: room.name, rate: money(room.salePriceIncTax), nights: new Set(), revenue: 0 }])
    );
    const products = new Map();
    // A night counts once per room, however it was recorded
    const nights = new Set();
    const addNights = (roomKey, checkIn, checkOut) => {
      for (const key of nightsWithin(checkIn, checkOut, from, to)) {
        nights.add(`${roomKey}:${key}`);
        roomRows.get(roomKey)?.nights.add(key);
      }
    };

    let roomSales = 0;
    let otherSales = 0;
    for (const sale of sales) {
      const day = days.get(getDateKey(sale.createdAt));
      if (!day) continue;
      const atHotel = String(sale.locationId || "") === String(location._id) || sale.location === location.name;
      const fromBooking = String(sale.externalId || "").startsWith(BOOKING_SOURCE_PREFIX);
      let roomValue = 0;
      for (const item of sale.items || []) {
        const id = String(item.productId || "");
        const value = lineValue(item);
        if (roomNames.has(id) || item.productType === "room" || fromBooking) {
          roomValue += value;
          const row = roomRows.get(id);
          if (row) row.revenue += value;
          // Stays taken as a reservation are counted from its own dates below
          if (!fromBooking) {
            const stay = soldStayKeys(item, sale.createdAt);
            addNights(id, stay.checkIn, stay.checkOut);
          }
        } else if (atHotel) {
          const key = id || String(item.name || "");
          if (!products.has(key)) products.set(key, { productId: id, name: item.name || "Item", qty: 0, revenue: 0 });
          const row = products.get(key);
          row.qty += Number(item.qty ?? item.quantity ?? 0) || 0;
          row.revenue += value;
        }
      }
      // The sale's own total, so discounts and fees on the whole sale are in
      const otherValue = atHotel ? Math.max(0, Number(sale.total || 0) - roomValue) : 0;
      day.roomRevenue += roomValue;
      day.otherRevenue += otherValue;
      if (roomValue > 0) roomSales += 1;
      if (otherValue > 0) otherSales += 1;
    }

    for (const stay of stays) {
      const known = stay.roomProduct
        ? String(stay.roomProduct)
        : rooms.find((room) => room.name.toLowerCase() === String(stay.roomName || "").toLowerCase())?._id;
      addNights(known ? String(known) : `booking-${stay._id}`, stayKey(stay.checkInDate), stayKey(stay.checkOutDate));
    }
    for (const entry of nights) days.get(entry.slice(-10)).nights += 1;

    const daily = [...days.values()].map((day) => ({ ...day, roomRevenue: money(day.roomRevenue), otherRevenue: money(day.otherRevenue) }));
    const sum = (key) => daily.reduce((total, day) => total + day[key], 0);
    const roomRevenue = money(sum("roomRevenue"));
    const otherRevenue = money(sum("otherRevenue"));
    const roomNightsAvailable = rooms.length * daily.length;
    const counts = (rows) => Object.fromEntries(["requested", "confirmed", "completed", "cancelled"].map((status) => [status, rows.find((row) => row._id === status)?.count || 0]));

    const states = rooms.map((room) => describeRoom(room));
    const guestOf = (stay) => ({ _id: String(stay._id), guestName: stay.guestName, phone: stay.phone, roomName: stay.roomName || "Any room" });

    return res.status(200).json({
      success: true,
      from,
      to,
      location,
      totals: {
        revenue: money(roomRevenue + otherRevenue),
        roomRevenue,
        otherRevenue,
        roomSales,
        otherSales,
        nights: nights.size,
        roomNightsAvailable,
        occupancy: ratio(nights.size, roomNightsAvailable),
        averageRate: nights.size ? money(roomRevenue / nights.size) : 0,
        stays: counts(stayCounts),
        tables: counts(tableCounts),
      },
      daily,
      rooms: [...roomRows.values()]
        .map((row) => ({ ...row, nights: row.nights.size, revenue: money(row.revenue), occupancy: ratio(row.nights.size, daily.length) }))
        .sort((a, b) => b.revenue - a.revenue || b.nights - a.nights || a.name.localeCompare(b.name, "en", { numeric: true })),
      products: [...products.values()].map((row) => ({ ...row, revenue: money(row.revenue) })).sort((a, b) => b.revenue - a.revenue),
      now: {
        today,
        rooms: states.length,
        available: states.filter((room) => room.status === "available").length,
        reserved: states.filter((room) => room.status === "reserved").length,
        occupied: states.filter((room) => room.status === "occupied").length,
        overdue: states.filter((room) => room.overdue).length,
        arrivals: todayStays.filter((stay) => stayKey(stay.checkInDate) === today).map(guestOf),
        departures: todayStays.filter((stay) => stayKey(stay.checkOutDate) === today).map(guestOf),
        requests: waitingStays + waitingTables,
      },
    });
  } catch (error) {
    console.error("Hotel report error:", error);
    return res.status(500).json({ success: false, message: "Could not build the hotel report." });
  }
}
