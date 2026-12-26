/**
 * Hotel → Rooms: every room, who is in it, checking guests in and out, and adding or changing rooms.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BedDouble, CalendarClock, DoorOpen, LogIn, LogOut, Pencil, Phone, Plus, RefreshCw } from "lucide-react";
import Loader from "@/components/Loader";
import ReservationForm from "@/components/hotel/ReservationForm";
import RoomForm from "@/components/hotel/RoomForm";
import HotelSales from "@/components/hotel/SalesTrend";
import { useDialog } from "@/components/DialogProvider";
import { Choices, Field, LoadError, Modal, PageHeader, callHotelApi, plural, shiftDay, shortDay, stampDay } from "@/components/hotel/shared";
import { useAuth } from "@/lib/useAuth";
import { apiClient } from "@/lib/api-client";
import { formatCurrency } from "@/lib/format";

const STATES = {
  available: { label: "Free", Icon: DoorOpen, badge: "bg-emerald-100 text-emerald-800" },
  reserved: { label: "Reserved", Icon: CalendarClock, badge: "bg-amber-100 text-amber-800" },
  occupied: { label: "Occupied", Icon: BedDouble, badge: "bg-sky-100 text-sky-800" },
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

function RoomCard({ room, today, busy, canReserve, canManage, onTake, onArrive, onCheckOut, onReserve, onEdit }) {
  const state = STATES[room.status];
  const next = room.upcoming.find((stay) => stay._id !== room.booking?.bookingId);
  const own = room.upcoming.find((stay) => stay._id === room.booking?.bookingId);
  return (
    <article className="content-card flex flex-col gap-3 !p-4">
      <div className="flex items-start gap-3">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
          {room.image ? (
            <img src={room.image} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <BedDouble className="h-6 w-6 text-gray-300" aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-gray-900">{room.name}</h3>
          <p className="text-sm text-gray-600">{formatCurrency(room.rate)} a night</p>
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
          {(room.booking.soldOnTill || own?.paidAtTill > 0) && (
            <p className="text-xs text-gray-500">
              {own?.nightsNotPaid > 0 ? `${formatCurrency(own.paidAtTill)} paid at the till, ${plural(own.nightsNotPaid, "night")} to pay` : "Paid at the till"}
            </p>
          )}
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
        {canManage && (
          <button type="button" onClick={() => onEdit(room)} aria-label={`Edit ${room.name}`} className={`btn-action-secondary ${smallButton} ml-auto`}>
            <Pencil className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Edit</span>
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
  // The room being changed, or {} for a new one
  const [editing, setEditing] = useState(null);
  const [savedCount, setSavedCount] = useState(0);
  const canReserve = hasPermission("hotel.reservations");
  const canManage = hasPermission("hotel.products");
  const canSeeSales = hasPermission("hotel.report");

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
    const amount = !stay ? "the room's price" : formatCurrency(stay.paidAtTill > 0 ? stay.nightsNotPaid * (stay.rate || room.rate) : stay.totalAmount);
    const record = await confirm({
      title: "Record the payment for this stay?",
      message: `This marks ${guestName}'s reservation completed and adds ${amount} to hotel sales. Choose No if it was already paid at the till.`,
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
    // The graph below has the new sale too
    setSavedCount((current) => current + 1);
    load();
  };

  return (
    <div className="page-container">
      <div className="page-content space-y-6">
        <PageHeader title="Rooms" subtitle="Who is in each room, and who is coming next.">
          <button type="button" onClick={load} disabled={loading} className="btn-action-secondary inline-flex items-center gap-2">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          {canManage && (
            <button type="button" onClick={() => setEditing({})} className="btn-action-secondary inline-flex items-center gap-2">
              <BedDouble className="h-4 w-4" /> Add room
            </button>
          )}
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
          <div className="content-card flex flex-col items-center gap-3 py-10 text-center text-sm text-gray-600">
            <BedDouble className="h-8 w-8 text-gray-300" />
            <p>{canManage ? "There are no rooms yet. Add the first one." : "There are no rooms yet. An admin can add them here."}</p>
            {canManage && (
              <button type="button" onClick={() => setEditing({})} className="btn-action-primary inline-flex items-center gap-2">
                <Plus className="h-4 w-4" /> Add room
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="content-card !p-4">
              <Choices
                label="Rooms to show"
                options={[
                  { key: "all", label: `All rooms (${rooms.length})` },
                  ...Object.entries(STATES).map(([key, state]) => ({ key, label: `${state.label} (${count(key)})` })),
                ]}
                value={filter}
                onChange={setFilter}
              />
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
                    canManage={canManage}
                    onTake={setTaking}
                    onArrive={(entry) => change(entry, { action: "check-in" })}
                    onCheckOut={checkOut}
                    onReserve={setReserving}
                    onEdit={setEditing}
                  />
                ))}
              </div>
            )}

            {canSeeSales && <HotelSales title="Room sales over time" roomsOnly refreshKey={savedCount} />}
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
      {editing && (
        <RoomForm
          room={editing._id ? editing : null}
          onClose={() => setEditing(null)}
          onSaved={({ message }) => {
            setEditing(null);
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
