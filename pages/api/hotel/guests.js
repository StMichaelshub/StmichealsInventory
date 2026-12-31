/**
 * GET /api/hotel/guests?search=
 * Everyone who has reserved, stayed, or is in a room now, newest first. The same phone number (or
 * email, when there is no number) is one guest.
 */
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware, isStaff } from "@/lib/auth-middleware";
import { describeRoom, findRooms, flatsAmong, stayMoney } from "@/lib/hotel";
import HotelBooking from "@/models/HotelBooking";
import HotelTableReservation from "@/models/HotelTableReservation";

const MAX_RESERVATIONS = 5000;
// 0803... and +234803... are the same number
const phoneKey = (phone) => String(phone || "").replace(/\D/g, "").slice(-10);

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (!isStaff(req)) return res.status(403).json({ success: false, message: "Your account can't see guests." });
  if (req.method !== "GET") return res.status(405).json({ success: false, message: "Method not allowed" });

  try {
    await mongooseConnect();
    const [stays, tables, rooms] = await Promise.all([
      HotelBooking.find({}).sort({ createdAt: -1 }).limit(MAX_RESERVATIONS).lean(),
      HotelTableReservation.find({}).sort({ createdAt: -1 }).limit(MAX_RESERVATIONS).lean(),
      findRooms(),
    ]);

    const guests = new Map();
    const guest = ({ name, phone, email, at }) => {
      const key = phoneKey(phone) || String(email || "").toLowerCase() || `name:${String(name).trim().toLowerCase()}`;
      if (!guests.has(key)) {
        guests.set(key, { key, name: "", phone: "", email: "", stays: 0, nights: 0, tables: 0, cancelled: 0, spent: 0, lastSeen: null, room: "" });
      }
      const row = guests.get(key);
      row.name = row.name || name || "";
      row.phone = row.phone || phone || "";
      row.email = row.email || email || "";
      if (at && (!row.lastSeen || new Date(at) > new Date(row.lastSeen))) row.lastSeen = at;
      return row;
    };

    for (const stay of stays) {
      const row = guest({ name: stay.guestName, phone: stay.phone, email: stay.email, at: stay.createdAt });
      if (stay.status === "cancelled") row.cancelled += 1;
      if (["confirmed", "completed"].includes(stay.status)) {
        row.stays += 1;
        row.nights += Number(stay.nights || 0);
      }
      // Someone who left with a balance only spent what they paid
      if (stay.status === "completed") row.spent += stay.unpaidReason && !stay.transactionId ? stayMoney(stay).paid : Number(stay.totalAmount || 0);
    }
    for (const table of tables) {
      const row = guest({ name: table.guestName, phone: table.phone, email: table.email, at: table.createdAt });
      if (table.status === "cancelled") row.cancelled += 1;
      else row.tables += 1;
    }
    const { flatOf } = flatsAmong(rooms);
    const bookingOf = (room) => (room ? describeRoom(room).booking?.bookingId : "");
    for (const entry of rooms) {
      const room = describeRoom(entry);
      if (!room.booking?.guestName) continue;
      // The guest of a whole flat is in the flat, not in each of its rooms
      if (room.booking.bookingId && bookingOf(flatOf(entry)) === room.booking.bookingId) continue;
      const row = guest({ name: room.booking.guestName, phone: room.booking.guestPhone, email: "", at: room.booking.checkInAt });
      if (room.status === "occupied") row.room = room.name;
    }

    const term = String(req.query.search || "").trim().toLowerCase();
    const digits = term.replace(/\D/g, "").replace(/^(0|234)/, "");
    const rows = [...guests.values()]
      .filter((row) => !term || `${row.name} ${row.email}`.toLowerCase().includes(term) || (digits.length > 2 && phoneKey(row.phone).includes(digits)))
      .sort((a, b) => new Date(b.lastSeen || 0) - new Date(a.lastSeen || 0));
    return res.status(200).json({ success: true, total: rows.length, guests: rows.slice(0, 500) });
  } catch (error) {
    console.error("Hotel guests error:", error);
    return res.status(500).json({ success: false, message: "The guests could not be loaded." });
  }
}
