/**
 * Hotel → Rooms: every room, who is in it, and checking guests in and out.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BedDouble, CalendarClock, DoorOpen, LogIn, LogOut, Phone, Plus, RefreshCw } from "lucide-react";
import Loader from "@/components/Loader";
import ReservationForm from "@/components/hotel/ReservationForm";
import { useDialog } from "@/components/DialogProvider";
import { Field, LoadError, Modal, PageHeader, callHotelApi, plural, shiftDay, shortDay, stampDay } from "@/components/hotel/shared";
import { useAuth } from "@/lib/useAuth";
import { apiClient } from "@/lib/api-client";
import { formatCurrency } from "@/lib/format";

const STATES = {
  available: { label: "Free", Icon: DoorOpen, badge: "bg-emerald-100 text-emerald-800", edge: "border-l-emerald-500" },
  reserved: { label: "Reserved", Icon: CalendarClock, badge: "bg-amber-100 text-amber-800", edge: "border-l-amber-500" },
  occupied: { label: "Occupied", Icon: BedDouble, badge: "bg-sky-100 text-sky-800", edge: "border-l-sky-600" },
};
const smallButton = "inline-flex items-center gap-1.5 !px-3 !py-1.5 text-xs disabled:opacity-50";

/** Takes a guest into a room: from a confirmed reservation, or someone who has just walked in. */
function CheckInForm({ room, today, onClose, onDone }) {
  const arrivals = room.upcoming.filter((stay) => stay.status === "confirmed" && stay.checkIn <= today && stay.checkOut > today);
  const [bookingId, setBookingId] = useState(arrivals[0]?._id || "");
  const [action, setAction] = useState("check-in");
  const [guest, setGuest] = useState({ guestName: "", guestPhone: "", checkOutDate: shiftDay(today, 1), notes: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const data = await callHotelApi("/api/hotel/rooms", { roomId: room._id, action, ...(bookingId ? { bookingId } : guest) });
      onDone(data.message);
    } catch (saveError) {
      setError(saveError.message);
      setSaving(false);
    }
  };
  const input = (key, props = {}) => (
    <input className="form-input" value={guest[key]} onChange={(event) => setGuest({ ...guest, [key]: event.target.value })} {...props} />
  );

  return (
    <Modal title={room.name} subtitle={`${formatCurrency(room.rate)} a night`} onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        {arrivals.length > 0 && (
          <Field label="Guest">
            <select className="form-select" value={bookingId} onChange={(event) => setBookingId(event.target.value)}>
              {arrivals.map((stay) => (
                <option key={stay._id} value={stay._id}>
                  {stay.guestName}, reserved {shortDay(stay.checkIn)} to {shortDay(stay.checkOut)}
                </option>
              ))}
              <option value="">Someone else</option>
            </select>
          </Field>
        )}
        {!bookingId && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Guest's name">{input("guestName", { required: true })}</Field>
            <Field label="Phone">{input("guestPhone", { type: "tel" })}</Field>
            <Field label="Check-out" hint="The room is freed at 12 noon that day.">
              {input("checkOutDate", { type: "date", required: true, min: shiftDay(today, 1) })}
            </Field>
            <Field label="Notes (optional)">{input("notes")}</Field>
          </div>
        )}
        <Field label="The guest is">
          <select className="form-select" value={action} onChange={(event) => setAction(event.target.value)}>
            <option value="check-in">Here now, check them in</option>
            <option value="reserve">On the way, hold the room</option>
          </select>
        </Field>
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
          This doesn&apos;t record a payment. Take it at the till, or mark the reservation completed when the guest leaves.
        </p>
        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-action-secondary">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="btn-action-primary disabled:opacity-50">
            {saving ? "Saving…" : action === "check-in" ? "Check in" : "Hold room"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RoomCard({ room, today, busy, canReserve, onTake, onArrive, onCheckOut, onReserve }) {
  const state = STATES[room.status];
  const next = room.upcoming.find((stay) => stay._id !== room.booking?.bookingId);
  return (
    <article className={`content-card flex flex-col gap-3 border-l-4 !p-4 ${state.edge}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-gray-900">{room.name}</h3>
          <p className="text-xs text-gray-500">{formatCurrency(room.rate)} a night</p>
        </div>
        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${state.badge}`}>
          <state.Icon className="h-3 w-3" /> {state.label}
        </span>
      </div>

      {room.booking && (
        <div className="text-sm text-gray-700">
          <p className="font-semibold text-gray-900">{room.booking.guestName || "Guest's name not entered"}</p>
          {room.booking.guestPhone && (
            <a href={`tel:${room.booking.guestPhone}`} className="inline-flex items-center gap-1 text-sky-700">
              <Phone className="h-3 w-3" /> {room.booking.guestPhone}
            </a>
          )}
          <p className={room.overdue ? "font-semibold text-red-600" : "text-gray-600"}>
            {room.overdue ? "Was due out " : "Until "}
            {stampDay(room.booking.checkOutAt) || "no date entered"}
          </p>
          {room.booking.soldOnTill && <p className="text-xs text-gray-500">Paid at the till</p>}
          {room.booking.notes && <p className="mt-1 text-xs text-gray-500">{room.booking.notes}</p>}
        </div>
      )}

      {next && (
        <p className="text-xs text-gray-600">
          {next.checkIn <= today ? "Arriving" : "Next"}: <span className="font-semibold">{next.guestName}</span>, {shortDay(next.checkIn)} to{" "}
          {shortDay(next.checkOut)}
          {next.status === "requested" && <span className="font-semibold text-amber-700"> · not confirmed yet</span>}
        </p>
      )}

      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        {room.status === "available" && (
          <button type="button" disabled={busy} onClick={() => onTake(room)} className={`btn-action-primary ${smallButton}`}>
            <LogIn className="h-3.5 w-3.5" /> Check in
          </button>
        )}
        {room.status === "reserved" && (
          <button type="button" disabled={busy} onClick={() => onArrive(room)} className={`btn-action-primary ${smallButton}`}>
            <LogIn className="h-3.5 w-3.5" /> Guest has arrived
          </button>
        )}
        {room.status !== "available" && (
          <button type="button" disabled={busy} onClick={() => onCheckOut(room)} className={`btn-action-secondary ${smallButton}`}>
            <LogOut className="h-3.5 w-3.5" /> {room.status === "occupied" ? "Check out" : "Free the room"}
          </button>
        )}
        {canReserve && (
          <button type="button" onClick={() => onReserve(room)} className={`btn-action-secondary ${smallButton}`}>
            <Plus className="h-3.5 w-3.5" /> Reserve
          </button>
        )}
      </div>
    </article>
  );
}

export default function HotelRoomsPage() {
  const { confirm, toast } = useDialog();
  const { hasPermission } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");
  const [busyId, setBusyId] = useState("");
  const [taking, setTaking] = useState(null);
  const [reserving, setReserving] = useState(null);
  const canReserve = hasPermission("hotel.reservations");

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

  const rooms = useMemo(() => data?.rooms || [], [data]);
  const count = (status) => rooms.filter((room) => room.status === status).length;
  const shown = filter === "all" ? rooms : rooms.filter((room) => room.status === filter);

  const change = async (room, body) => {
    setBusyId(room._id);
    try {
      const result = await callHotelApi("/api/hotel/rooms", { roomId: room._id, ...body });
      toast({ title: "Rooms", message: result.message, tone: "success" });
      return result;
    } catch (changeError) {
      toast({ title: "Not changed", message: changeError.message, tone: "danger" });
      return null;
    } finally {
      setBusyId("");
      load();
    }
  };

  const checkOut = async (room) => {
    const guestName = room.booking?.guestName || "the guest";
    const leaving = room.status === "occupied";
    const ok = await confirm({
      title: leaving ? `Check out of ${room.name}?` : `Free ${room.name}?`,
      message: leaving ? `The room will be free for the next guest once ${guestName} leaves.` : `The room will no longer be held for ${guestName}.`,
      confirmLabel: leaving ? "Check out" : "Free the room",
      cancelLabel: "Not yet",
      tone: "warning",
    });
    if (!ok) return;
    const result = await change(room, { action: "check-out" });
    if (!result || !leaving || !result.bookingId || !canReserve) return;

    const stay = room.upcoming.find((entry) => entry._id === result.bookingId);
    const record = await confirm({
      title: "Record the payment for this stay?",
      message: `This marks ${guestName}'s reservation completed and adds ${stay ? formatCurrency(stay.totalAmount) : "the room's price"} to hotel sales. Choose No if it was already paid at the till.`,
      confirmLabel: "Yes, record it",
      cancelLabel: "No",
      tone: "info",
    });
    if (!record) return;
    try {
      await apiClient.put(`/api/hotel/reservations/${result.bookingId}`, { kind: "stay", status: "completed" });
      toast({ title: "Payment recorded", message: "The reservation is completed and the sale is in the Hotel Report.", tone: "success" });
    } catch (recordError) {
      toast({
        title: "Payment not recorded",
        message: recordError?.response?.data?.error || "Mark the reservation completed under Hotel Reservations.",
        tone: "danger",
      });
    }
    load();
  };

  return (
    <div className="page-container">
      <div className="page-content space-y-6">
        <PageHeader title="Rooms" subtitle="Who is in each room, and who is coming next.">
          <button type="button" onClick={load} disabled={loading} className="btn-action-secondary inline-flex items-center gap-2">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          {canReserve && (
            <button type="button" onClick={() => setReserving({ _id: "" })} className="btn-action-primary inline-flex items-center gap-2">
              <Plus className="h-4 w-4" /> New reservation
            </button>
          )}
        </PageHeader>

        {error && !data ? (
          <LoadError message={error} onRetry={load} />
        ) : !data ? (
          <div className="content-card text-center">
            <Loader size="md" text="Loading the rooms..." />
          </div>
        ) : rooms.length === 0 ? (
          <div className="content-card text-sm text-gray-700">
            There are no rooms yet. Add each room as a product of type Room in{" "}
            <Link href="/hotel/products" className="font-semibold text-sky-700 underline">
              Hotel Products
            </Link>
            .
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {[
                { key: "all", label: "All rooms", total: rooms.length },
                ...Object.entries(STATES).map(([key, state]) => ({ key, label: state.label, total: count(key) })),
              ].map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setFilter(option.key)}
                  aria-pressed={filter === option.key}
                  className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
                    filter === option.key ? "bg-sky-700 text-white" : "bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-sky-50"
                  }`}
                >
                  {option.label} ({option.total})
                </button>
              ))}
            </div>

            {data.withoutRoom.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {plural(data.withoutRoom.length, "reservation")} {data.withoutRoom.length === 1 ? "has" : "have"} no room chosen yet:{" "}
                {data.withoutRoom.map((stay) => `${stay.guestName} (${shortDay(stay.checkIn)})`).join(", ")}.{" "}
                <Link href="/hotel/reservations" className="font-semibold underline">
                  Open Hotel Reservations
                </Link>
              </div>
            )}

            {shown.length === 0 ? (
              <p className="content-card text-sm text-gray-600">No rooms are {STATES[filter].label.toLowerCase()} right now.</p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {shown.map((room) => (
                  <RoomCard
                    key={room._id}
                    room={room}
                    today={data.today}
                    busy={busyId === room._id}
                    canReserve={canReserve}
                    onTake={setTaking}
                    onArrive={(entry) => change(entry, { action: "check-in" })}
                    onCheckOut={checkOut}
                    onReserve={setReserving}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {taking && (
        <CheckInForm
          room={taking}
          today={data.today}
          onClose={() => setTaking(null)}
          onDone={(message) => {
            setTaking(null);
            toast({ title: "Rooms", message, tone: "success" });
            load();
          }}
        />
      )}
      {reserving && (
        <ReservationForm
          startRoomId={reserving._id}
          onClose={() => setReserving(null)}
          onSaved={(saved) => {
            setReserving(null);
            toast({
              title: "Reservation saved",
              message: `${saved.guestName} is ${saved.status === "confirmed" ? "confirmed" : "waiting to be confirmed"}.`,
              tone: "success",
            });
            load();
          }}
        />
      )}
    </div>
  );
}
