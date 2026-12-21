/**
 * Hotel → Overview: the hotel today. Who arrives and leaves, which rooms are free, what is waiting for
 * an answer, and, for those allowed to see it, this month's sales.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, BellRing, LogIn, LogOut, Plus, RefreshCw } from "lucide-react";
import Loader from "@/components/Loader";
import ReservationForm from "@/components/hotel/ReservationForm";
import { useDialog } from "@/components/DialogProvider";
import { LoadError, PageHeader, TakingsChart, Tile, callHotelApi, percent, plural, shortDay } from "@/components/hotel/shared";
import { useAuth } from "@/lib/useAuth";
import { HOTEL_PAGES } from "@/lib/hotelPages";
import { getTodayDateKey } from "@/lib/dateFilter";
import { formatCurrency, formatNumber } from "@/lib/format";

function GuestList({ title, Icon, guests, empty }) {
  return (
    <section className="content-card">
      <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-gray-900">
        <Icon className="h-4 w-4 text-sky-700" /> {title} ({guests.length})
      </h2>
      {guests.length === 0 ? (
        <p className="text-sm text-gray-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {guests.map((guest) => (
            <li key={guest.key} className="flex items-start justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block font-medium text-gray-900">{guest.name}</span>
                <span className="block text-xs text-gray-500">{guest.detail}</span>
              </span>
              {guest.phone && (
                <a href={`tel:${guest.phone}`} className="shrink-0 text-sky-700">
                  {guest.phone}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function HotelOverviewPage() {
  const { toast } = useDialog();
  const { hasPermission } = useAuth();
  const today = getTodayDateKey();
  const canSeeSales = hasPermission("hotel.report");
  const canReserve = hasPermission("hotel.reservations");
  const [data, setData] = useState(null);
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reserving, setReserving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rooms, month] = await Promise.all([
        callHotelApi("/api/hotel/rooms"),
        canSeeSales ? callHotelApi(`/api/hotel/report?from=${today.slice(0, 8)}01&to=${today}`).catch(() => null) : null,
      ]);
      setData(rooms);
      setReport(month);
      setError("");
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [canSeeSales, today]);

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
  const count = (status) => rooms.filter((room) => room.status === status).length;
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
    .filter((room) => room.booking && (room.overdue || (room.booking.checkOutAt && new Date(new Date(room.booking.checkOutAt).getTime() + 3600000).toISOString().slice(0, 10) <= today)))
    .map((room) => ({
      key: room._id,
      name: room.booking.guestName || "Guest's name not entered",
      phone: room.booking.guestPhone,
      detail: `${room.name}${room.overdue ? " · past check-out time" : ""}`,
    }));
  const coming = stays
    .filter((stay) => stay.status === "confirmed" && stay.checkIn > today)
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn))
    .slice(0, 6);
  const links = HOTEL_PAGES.filter((page) => page.href !== "/hotel" && page.permissions.some((permission) => hasPermission(permission)));

  return (
    <div className="page-container">
      <div className="page-content space-y-6">
        <PageHeader title="Hotel" subtitle={`Today, ${shortDay(today)}`}>
          <button type="button" onClick={load} disabled={loading} className="btn-action-secondary inline-flex items-center gap-2">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          {canReserve && (
            <button type="button" onClick={() => setReserving(true)} className="btn-action-primary inline-flex items-center gap-2">
              <Plus className="h-4 w-4" /> New reservation
            </button>
          )}
        </PageHeader>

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
          <Tile label="Free rooms" value={`${count("available")} of ${rooms.length}`} />
          <Tile label="Occupied" value={formatNumber(count("occupied"))} hint={rooms.length ? `${Math.round((count("occupied") / rooms.length) * 100)}% of rooms` : undefined} />
          <Tile label="Held for a guest" value={formatNumber(count("reserved"))} />
          <Tile
            label="Past check-out time"
            value={formatNumber(rooms.filter((room) => room.overdue).length)}
            alert={rooms.some((room) => room.overdue)}
            hint={rooms.some((room) => room.overdue) ? "Check them out in Rooms" : "Nobody is late"}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <GuestList title="Arriving" Icon={LogIn} guests={arrivals} empty="Nobody is due to arrive today." />
          <GuestList title="Leaving today" Icon={LogOut} guests={leaving} empty="Nobody is due to leave today." />
          <section className="content-card">
            <h2 className="mb-3 text-base font-semibold text-gray-900">Coming up</h2>
            {coming.length === 0 ? (
              <p className="text-sm text-gray-500">No confirmed stays after today.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {coming.map((stay) => (
                  <li key={stay._id} className="flex justify-between gap-3 py-2 text-sm">
                    <span className="min-w-0">
                      <span className="block font-medium text-gray-900">{stay.guestName}</span>
                      <span className="block text-xs text-gray-500">{stay.roomName || "No room chosen"}</span>
                    </span>
                    <span className="shrink-0 text-gray-600">{shortDay(stay.checkIn)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {report && (
          <section className="content-card">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold text-gray-900">Sales this month</h2>
              <Link href="/hotel/report" className="text-sm font-semibold text-sky-700 hover:underline">
                Open the full report
              </Link>
            </div>
            <p className="mb-3 text-sm text-gray-600">
              <span className="text-xl font-bold text-gray-900">{formatCurrency(report.totals.revenue)}</span> · rooms {formatCurrency(report.totals.roomRevenue)} ·
              food, drinks and other {formatCurrency(report.totals.otherRevenue)} · rooms filled {percent(report.totals.occupancy)}
            </p>
            {report.totals.revenue > 0 ? (
              <TakingsChart daily={report.daily} className="h-56" />
            ) : (
              <p className="py-6 text-center text-sm text-gray-500">No hotel sales yet this month.</p>
            )}
          </section>
        )}

        <nav aria-label="Hotel pages" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {links.map((page) => (
            <Link key={page.href} href={page.href} className="content-card flex items-center justify-between !p-4 font-semibold text-gray-900 hover:bg-gray-50">
              {page.label} <ArrowRight className="h-4 w-4 text-gray-400" />
            </Link>
          ))}
        </nav>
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
