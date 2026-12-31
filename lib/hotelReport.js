/**
 * The hotel report, worked out for a range of Lagos days (from and to are YYYY-MM-DD; either may
 * be left out). Used by GET /api/hotel/report, the dashboard and the AI assistant, so they agree.
 * With compare on, it also has the days to compare with (as many days just before, or the same days a
 * year earlier for close to a year), and a point per hour, day, week or month for the sales graph.
 *
 *   totals    room and other takings, nights sold, occupancy, average room rate, reservations
 *   daily     takings per day (for the chart)
 *   rooms     per room: nights and takings
 *   products  the hotel's food, drinks and other items sold
 *   now       rooms by state, today's arrivals and departures, requests waiting for an answer
 *   previous  the totals of the days compared with (compare only)
 *   trend     { by, options, points } for the graph (compare only)
 *
 * Hotel takings are: every completed or credit sale at the Hotel location (tills, and completed stays,
 * which are saved as a sale), plus rooms sold from any other till.
 *
 * A whole flat is its rooms: a night in it counts as a night in each of them, and only single rooms
 * are counted as rooms the hotel has. What it was sold for is on the flat's own row.
 */
import { getLagosDayRange } from "@/lib/bakery";
import { getDateTimeParts, getTodayDateKey } from "@/lib/dateFilter";
import { previousDays } from "@/lib/periods";
import {
  BOOKING_SOURCE_PREFIX,
  daysBetween,
  describeRoom,
  findRooms,
  flatsAmong,
  getHotelLocation,
  isDateKey,
  isFlat,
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

/** How the graph can be split for this many days, and how it is split unless another way is asked for. */
function trendSteps(length) {
  if (length === 1) return { options: ["hour"], usual: "hour" };
  const options = [length <= 100 && "day", length >= 14 && "week", length >= 60 && "month"].filter(Boolean);
  return { options, usual: length <= 45 ? "day" : length <= 190 ? "week" : "month" };
}

/** The days to compare with. Close to a year is set beside the year before, so months face the same months. */
function daysToCompare(range) {
  const length = daysBetween(range.from, range.to) + 1;
  if (length <= 300) return previousDays(range);
  const back = -Math.max(365, length);
  return { from: shiftDay(range.from, back), to: shiftDay(range.to, back) };
}

/** Adds up the sales and nights of one range of days. */
function tally({ from, to }, { sales, stays, withStay, rooms, location }) {
  const days = new Map();
  for (let index = 0; index <= daysBetween(from, to); index += 1) {
    const key = shiftDay(from, index);
    days.set(key, { dayKey: key, roomRevenue: 0, otherRevenue: 0, nights: 0 });
  }
  const hours = Array.from({ length: 24 }, () => ({ roomRevenue: 0, otherRevenue: 0 }));
  const roomRows = new Map(
    rooms.map((room) => [
      String(room._id),
      { roomId: String(room._id), name: room.name, isFlat: isFlat(room), rate: money(room.salePriceIncTax), nights: new Set(), revenue: 0 },
    ])
  );
  const { insideOf } = flatsAmong(rooms);
  const insideIds = new Map(rooms.filter(isFlat).map((flat) => [String(flat._id), insideOf(flat).map((room) => String(room._id))]));
  const products = new Map();
  // A night counts once per room, however it was recorded
  const nights = new Set();
  const addNights = (roomKey, checkIn, checkOut) => {
    for (const key of nightsWithin(checkIn, checkOut, from, to)) {
      roomRows.get(roomKey)?.nights.add(key);
      const inside = insideIds.get(roomKey) || [];
      for (const id of inside) roomRows.get(id).nights.add(key);
      for (const id of inside.length ? inside : [roomKey]) nights.add(`${id}:${key}`);
    }
  };

  let roomSales = 0;
  let otherSales = 0;
  for (const sale of sales) {
    const day = days.get(sale.dayKey);
    if (!day) continue;
    const atHotel = String(sale.locationId || "") === String(location._id) || sale.location === location.name;
    const fromBooking = String(sale.externalId || "").startsWith(BOOKING_SOURCE_PREFIX);
    let roomValue = 0;
    for (const item of sale.items || []) {
      const id = String(item.productId || "");
      const value = lineValue(item);
      if (roomRows.has(id) || item.productType === "room" || fromBooking) {
        roomValue += value;
        const row = roomRows.get(id);
        if (row) row.revenue += value;
        // Nights with a stay on record are counted from its own room and dates below
        if (!fromBooking && !withStay.has(String(sale._id))) {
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
    for (const entry of [day, hours[sale.hour]]) {
      entry.roomRevenue += roomValue;
      entry.otherRevenue += otherValue;
    }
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
  const roomNightsAvailable = rooms.filter((room) => !isFlat(room)).length * daily.length;
  return {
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
    },
    daily,
    hours,
    rooms: [...roomRows.values()]
      .map((row) => ({ ...row, nights: row.nights.size, revenue: money(row.revenue), occupancy: ratio(row.nights.size, daily.length) }))
      .sort((a, b) => b.revenue - a.revenue || b.nights - a.nights || a.name.localeCompare(b.name, "en", { numeric: true })),
    products: [...products.values()].map((row) => ({ ...row, revenue: money(row.revenue) })).sort((a, b) => b.revenue - a.revenue),
  };
}

/**
 * The points of the sales graph. Each one also holds the same stretch of the days compared with: the
 * first day of the range sits beside the first of those, and so on. Weeks are counted back from the
 * last day, so the latest one is always seven full days.
 */
function buildTrend({ by, current, previous, today }) {
  const points = new Map();
  const add = (key, dayKey, beforeKey, now, then, ahead) => {
    if (!points.has(key)) {
      const nothing = { roomRevenue: 0, otherRevenue: 0, nights: 0 };
      points.set(key, { key, from: dayKey, to: dayKey, ...nothing, before: { from: beforeKey, to: beforeKey, ...nothing }, ahead });
    }
    const point = points.get(key);
    point.to = dayKey;
    point.before.to = beforeKey;
    point.ahead = point.ahead && ahead;
    for (const field of ["roomRevenue", "otherRevenue", "nights"]) {
      point[field] = money(point[field] + (now[field] || 0));
      point.before[field] = money(point.before[field] + (then[field] || 0));
    }
  };

  if (by === "hour") {
    const day = current.daily[0].dayKey;
    const hourNow = Number(getDateTimeParts(new Date()).hour);
    current.hours.forEach((now, hour) => {
      const ahead = day > today || (day === today && hour > hourNow);
      add(String(hour).padStart(2, "0"), day, previous.daily[0].dayKey, now, previous.hours[hour], ahead);
    });
  } else {
    current.daily.forEach((now, index) => {
      const then = previous.daily[index];
      const weeksBack = Math.floor((current.daily.length - 1 - index) / 7);
      const key = by === "month" ? now.dayKey.slice(0, 7) : by === "week" ? `week-${weeksBack}` : now.dayKey;
      add(key, now.dayKey, then.dayKey, now, then, now.dayKey > today);
    });
  }
  return [...points.values()];
}

export async function buildHotelReport({ from: fromKey, to: toKey, by, compare = false } = {}) {
  const today = getTodayDateKey();
  let to = isDateKey(toKey) ? toKey : today;
  let from = isDateKey(fromKey) ? fromKey : shiftDay(to, -6);
  if (from > to) [from, to] = [to, from];
  if (daysBetween(from, to) >= MAX_DAYS) from = shiftDay(to, -(MAX_DAYS - 1));

  const location = await getHotelLocation();
  if (!location) throw Object.assign(new Error("There's no Hotel location. Add one in Setup first."), { status: 400 });
  const rooms = await findRooms();
  const roomIds = rooms.map((room) => room._id);
  const before = daysToCompare({ from, to });
  const first = compare ? before.from : from;
  const inRange = { $gte: getLagosDayRange(from).start, $lte: getLagosDayRange(to).end };

  const [foundSales, stays, stayCounts, tableCounts, todayStays, waitingStays, waitingTables] = await Promise.all([
    Transaction.find({
      createdAt: { ...inRange, $gte: getLagosDayRange(first).start },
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
      checkOutDate: { $gt: stayDate(first) },
    })
      .select("roomProduct roomName checkInDate checkOutDate status")
      .lean(),
    // Guests who walked in at the till didn't reserve
    HotelBooking.aggregate([{ $match: { createdAt: inRange, walkIn: { $ne: true } } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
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

  const sales = foundSales.map((sale) => {
    const { dateKey, hour } = getDateTimeParts(sale.createdAt);
    return { ...sale, dayKey: dateKey, hour: Number(hour) };
  });
  // Rooms sold at a till that have a stay: the guest may have moved room or changed the dates since
  const roomSaleIds = sales.filter((sale) => (sale.items || []).some((item) => item.productType === "room")).map((sale) => String(sale._id));
  const withStay = new Set(roomSaleIds.length ? await HotelBooking.distinct("tillSales.saleId", { "tillSales.saleId": { $in: roomSaleIds } }) : []);
  const found = { sales, stays, withStay, rooms, location };
  const current = tally({ from, to }, found);
  const counts = (rows) => Object.fromEntries(["requested", "confirmed", "completed", "cancelled"].map((status) => [status, rows.find((row) => row._id === status)?.count || 0]));

  const states = rooms.filter((room) => !isFlat(room)).map((room) => describeRoom(room));
  const guestOf = (stay) => ({ _id: String(stay._id), guestName: stay.guestName, phone: stay.phone, roomName: stay.roomName || "Any room" });

  const report = {
    from,
    to,
    location,
    totals: { ...current.totals, stays: counts(stayCounts), tables: counts(tableCounts) },
    daily: current.daily,
    rooms: current.rooms,
    products: current.products,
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
  };
  if (!compare) return report;

  const previous = tally(before, found);
  const { options, usual } = trendSteps(current.daily.length);
  const step = options.includes(by) ? by : usual;
  return {
    ...report,
    previous: { ...before, totals: previous.totals },
    trend: { by: step, options, points: buildTrend({ by: step, current, previous, today }) },
  };
}
