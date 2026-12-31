/**
 * Hotel → Overview: the hotel today. Who arrives and leaves, which rooms are free, what is waiting for
 * an answer, and, for those allowed to see it, sales over a chosen period.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, BarChart3, BedDouble, BellRing, CalendarCheck, CalendarDays, LogIn, LogOut, Package, Plus, RefreshCw, Users } from "lucide-react";
import Loader from "@/components/Loader";
import ReservationForm from "@/components/hotel/ReservationForm";
import HotelSales from "@/components/hotel/SalesTrend";
import { useDialog } from "@/components/DialogProvider";
import { LoadError, PageHeader, Panel, Tile, callHotelApi, plural, shortDay } from "@/components/hotel/shared";
import { useAuth } from "@/lib/useAuth";
import { HOTEL_PAGES } from "@/lib/hotelPages";
import { getTodayDateKey } from "@/lib/dateFilter";
import { formatNumber } from "@/lib/format";

const PAGE_ICONS = {
  "/hotel/reservations": CalendarCheck,
  "/hotel/rooms": BedDouble,
  "/hotel/products": Package,
  "/hotel/guests": Users,
  "/hotel/report": BarChart3,
};

function GuestList({ title, Icon, guests, empty }) {
  return (
    <Panel title={title} Icon={Icon} bodyClassName="px-5 py-3">
      {guests.length === 0 ? (
        <p className="py-2 text-sm text-gray-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {guests.map((guest) => (
            <li key={guest.key} className="flex items-start justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block font-medium text-gray-900">{guest.name}</span>
                <span className="block text-xs text-gray-500">{guest.detail}</span>
              </span>
              {guest.day && <span className="shrink-0 text-gray-600">{guest.day}</span>}
              {guest.phone && (
                <a href={`tel:${guest.phone}`} className="shrink-0 text-sky-700">
                  {guest.phone}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export default function HotelOverviewPage() {
  const { toast } = useDialog();
  const { hasPermission } = useAuth();
  const today = getTodayDateKey();
  const canSeeSales = hasPermission("hotel.report");
  const canReserve = hasPermission("hotel.reservations");
  const [data, setData] = useState(null);
  const [loads, setLoads] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reserving, setReserving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await callHotelApi("/api/hotel/rooms"));
      setError("");
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error && !data) {
    return (
      <div className="page-container">
        <div className="page-content">
          <LoadError message={error} onRetry={load} />
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page-container text-center">
        <Loader size="md" text="Loading the hotel..." />
      </div>
    );
  }

  const { rooms } = data;
  // A whole flat is its rooms, so only single rooms are counted; its guest is listed once, by the flat
  const single = rooms.filter((room) => !room.isFlat);
  const count = (status) => single.filter((room) => room.status === status).length;
  const late = rooms.filter((room) => room.overdue && !room.takenWithFlat).length;
  const stays = [...rooms.flatMap((room) => room.upcoming.map((stay) => ({ ...stay, roomName: room.name }))), ...data.withoutRoom];
  const requests = stays.filter((stay) => stay.status === "requested");
  // Guests already in their room have arrived
  const inRoom = new Set(rooms.filter((room) => room.status === "occupied").map((room) => room.booking?.bookingId).filter(Boolean));
  const arrivals = stays
    .filter((stay) => stay.status === "confirmed" && stay.checkIn <= today && stay.checkOut > today && !inRoom.has(stay._id))
    .map((stay) => ({
      key: stay._id,
      name: stay.guestName,
      phone: stay.phone,
      detail: `${stay.roomName || "No room chosen"} · ${plural(stay.nights, "night")}${stay.checkIn < today ? ` · expected ${shortDay(stay.checkIn)}` : ""}`,
    }));
  const leaving = rooms
    .filter((room) => room.booking && !room.takenWithFlat && (room.overdue || (room.booking.checkOutAt && new Date(new Date(room.booking.checkOutAt).getTime() + 3600000).toISOString().slice(0, 10) <= today)))
    .map((room) => ({
      key: room._id,
      name: room.booking.guestName || "Guest's name not entered",
      phone: room.booking.guestPhone,
      detail: `${room.name}${room.overdue ? " · past check-out time" : ""}`,
    }));
  const coming = stays
    .filter((stay) => stay.status === "confirmed" && stay.checkIn > today)
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn))
    .slice(0, 6)
    .map((stay) => ({ key: stay._id, name: stay.guestName, detail: stay.roomName || "No room chosen", day: shortDay(stay.checkIn) }));
  const links = HOTEL_PAGES.filter((page) => page.href !== "/hotel" && page.permissions.some((permission) => hasPermission(permission)));

  return (
    <div className="page-container">
      <div className="page-content space-y-6">
        <PageHeader title="Hotel" subtitle={`Today, ${shortDay(today)}`}>
          <button
            type="button"
            onClick={() => {
              load();
              setLoads(loads + 1);
            }}
            disabled={loading}
            className="btn-action-secondary inline-flex items-center gap-2"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          {canReserve && (
            <button type="button" onClick={() => setReserving(true)} className="btn-action-primary inline-flex items-center gap-2">
              <Plus className="h-4 w-4" /> New reservation
            </button>
          )}
        </PageHeader>

        {/* On a phone the menu has these, so today's figures come first */}
        <nav aria-label="Hotel pages" className="hidden gap-3 sm:grid sm:grid-cols-2 lg:grid-cols-5">
          {links.map((page) => {
            const Icon = PAGE_ICONS[page.href] || ArrowRight;
            return (
              <Link key={page.href} href={page.href} className="content-card group flex items-center justify-between gap-2 !p-4 hover:bg-gray-50">
                <span className="flex items-center gap-3 text-sm font-semibold text-gray-900">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-gray-200 bg-gray-50 text-gray-700">
                    <Icon className="h-4 w-4" />
                  </span>
                  {page.label.replace(/^Hotel /, "")}
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-gray-400 transition group-hover:translate-x-0.5" />
              </Link>
            );
          })}
        </nav>

        {requests.length > 0 && (
          <Link
            href="/hotel/reservations"
            className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 hover:bg-amber-100"
          >
            <span className="flex items-center gap-2">
              <BellRing className="h-4 w-4 shrink-0" /> {plural(requests.length, "room request")} waiting for an answer
            </span>
            <ArrowRight className="h-4 w-4 shrink-0" />
          </Link>
        )}

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Tile label="Free rooms" value={`${count("available")} of ${single.length}`} hint="Ready for a guest" />
          <Tile label="Occupied" value={formatNumber(count("occupied"))} hint={single.length ? `${Math.round((count("occupied") / single.length) * 100)}% of rooms` : undefined} />
          <Tile label="Held for a guest" value={formatNumber(count("reserved"))} hint="Reserved, not here yet" />
          <Tile
            label="Past check-out time"
            value={formatNumber(late)}
            alert={late > 0}
            hint={late > 0 ? "Check them out in Rooms" : "Nobody is late"}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <GuestList title={`Arriving (${arrivals.length})`} Icon={LogIn} guests={arrivals} empty="Nobody is due to arrive today." />
          <GuestList title={`Leaving today (${leaving.length})`} Icon={LogOut} guests={leaving} empty="Nobody is due to leave today." />
          <GuestList title="Coming up" Icon={CalendarDays} guests={coming} empty="No confirmed stays after today." />
        </div>

        {canSeeSales && <HotelSales refreshKey={loads} />}
      </div>

      {reserving && (
        <ReservationForm
          onClose={() => setReserving(false)}
          onSaved={(saved) => {
            setReserving(false);
            toast({ title: "Reservation saved", message: `${saved.guestName}'s reservation is saved.`, tone: "success" });
            load();
          }}
        />
      )}
    </div>
  );
}
