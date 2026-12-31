/**
 * Hotel → Rooms: every room and flat, who is in it and what they owe, checking guests in and out,
 * adding or changing rooms, and the check-out time.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BedDouble, CalendarClock, Clock, DoorOpen, LogIn, LogOut, Pencil, Phone, Plus, RefreshCw } from "lucide-react";
import Loader from "@/components/Loader";
import ReservationForm from "@/components/hotel/ReservationForm";
import RoomForm from "@/components/hotel/RoomForm";
import HotelSales from "@/components/hotel/SalesTrend";
import { useDialog } from "@/components/DialogProvider";
import { Choices, Field, LoadError, Modal, PageHeader, callHotelApi, plural, shiftDay, shortDay, stampDay, timeText } from "@/components/hotel/shared";
import { useAuth } from "@/lib/useAuth";
import { formatCurrency } from "@/lib/format";

const STATES = {
  available: { label: "Free", Icon: DoorOpen, badge: "bg-emerald-100 text-emerald-800" },
  // A flat with guests in some of its rooms: it can't be let whole
  part: { label: "Part taken", Icon: BedDouble, badge: "bg-amber-100 text-amber-800" },
  reserved: { label: "Reserved", Icon: CalendarClock, badge: "bg-amber-100 text-amber-800" },
  occupied: { label: "Occupied", Icon: BedDouble, badge: "bg-sky-100 text-sky-800" },
};
const stateOf = (room) => (room.takenInside.length ? "part" : room.status);
const wholeFlat = (room) => (room.isFlat ? `Whole flat: ${room.inside.map((one) => one.name).join(", ")}` : "");
const smallButton = "inline-flex items-center gap-1.5 !px-3 !py-1.5 text-xs disabled:opacity-50";

/** Takes a guest into a room: from a confirmed reservation, or someone who has just walked in. */
function CheckInForm({ room, today, checkOutTime, onClose, onDone }) {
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
    <Modal title={room.name} subtitle={[`${formatCurrency(room.rate)} a night`, wholeFlat(room)].filter(Boolean).join(". ")} onClose={onClose}>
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
            <Field label="Check-out" hint={`They leave by ${timeText(checkOutTime)} that day.`}>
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
          This doesn&apos;t record a payment. Take it at the till, all of it or in parts. The guest can&apos;t be checked out until it is all paid.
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

/**
 * A guest who still has something to pay is leaving: record it as paid here, or let them go without.
 * canRecord: may mark the stay completed. canLeaveUnpaid: an admin.
 */
function BalanceForm({ room, canRecord, canLeaveUnpaid, onClose, onDone }) {
  // Someone who leaves early pays only for the nights they stayed
  const stay = { ...room.stay, ...room.leaving };
  const early = stay.nights < room.stay.nights;
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const run = async (work) => {
    setSaving(true);
    setError("");
    try {
      onDone(await work());
    } catch (refusal) {
      setError(refusal.message);
      setSaving(false);
    }
  };
  return (
    <Modal title={`${stay.guestName} still has ${formatCurrency(stay.due)} to pay`} subtitle={room.name} onClose={onClose}>
      <div className="space-y-4">
        <dl className="grid grid-cols-3 gap-3 rounded-lg bg-gray-50 px-4 py-3 text-sm">
          {[
            [plural(stay.nights, "night"), stay.charge],
            ["Paid at the till", stay.paid],
            ["Balance", stay.due],
          ].map(([label, amount]) => (
            <div key={label}>
              <dt className="text-gray-600">{label}</dt>
              <dd className="font-semibold text-gray-900">{formatCurrency(amount)}</dd>
            </div>
          ))}
        </dl>
        {early && (
          <p className="text-sm text-gray-700">
            They booked {plural(room.stay.nights, "night")} and are leaving early, so they pay for {stay.nights}.
          </p>
        )}
        <p className="text-sm text-gray-700">
          Take the balance at the till, then check them out.{canRecord && " Or record it here if it was paid another way: it is added to hotel sales."}
        </p>
        {canRecord && (
          <button
            type="button"
            disabled={saving || !(stay.due > 0)}
            onClick={() =>
              run(async () => {
                await callHotelApi(`/api/hotel/reservations/${stay._id}`, { kind: "stay", status: "completed" }, "PUT");
                return `${formatCurrency(stay.due)} is recorded, and ${room.name} is free again.`;
              })
            }
            className="btn-action-primary w-full justify-center disabled:opacity-50"
          >
            {formatCurrency(stay.due)} is paid. Record it and check out
          </button>
        )}
        {canLeaveUnpaid && (
          <div className="space-y-2 border-t border-gray-200 pt-4">
            <Field label="Leaving without paying it: why?">
              <input className="form-input" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} placeholder="For example: their company will transfer it" />
            </Field>
            <button
              type="button"
              disabled={saving || !reason.trim()}
              onClick={() => run(async () => (await callHotelApi("/api/hotel/rooms", { roomId: room._id, action: "check-out", unpaidReason: reason })).message)}
              className="btn-action-secondary w-full justify-center disabled:opacity-50"
            >
              Check out without the balance
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** When guests leave. For admins; the tills use the same time. */
function CheckOutTimeForm({ time, onClose, onDone }) {
  const [chosen, setChosen] = useState(time);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      onDone((await callHotelApi("/api/hotel/rooms", { action: "check-out-time", time: chosen })).message);
    } catch (refusal) {
      setError(refusal.message);
      setSaving(false);
    }
  };
  return (
    <Modal title="Check-out time" subtitle="Guests leave by this time on their last day." onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        <Field label="Time" hint="It also applies to the guests who have rooms now, and to the tills.">
          <input type="time" required className="form-input" value={chosen} onChange={(event) => setChosen(event.target.value)} />
        </Field>
        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-action-secondary">
            Cancel
          </button>
          <button type="submit" disabled={saving || !chosen || chosen === time} className="btn-action-primary disabled:opacity-50">
            {saving ? "Saving…" : "Save time"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RoomCard({ room, today, busy, canReserve, canManage, onTake, onArrive, onCheckOut, onReserve, onEdit }) {
  const state = STATES[stateOf(room)];
  const next = [...room.upcoming, ...room.related.filter((one) => !one.hasRoom)].sort((a, b) => a.checkIn.localeCompare(b.checkIn)).find((stay) => stay._id !== room.booking?.bookingId);
  const { stay } = room;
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
          {(room.isFlat || room.flat) && <p className="text-xs text-gray-500">{wholeFlat(room) || `In ${room.flat.name}`}</p>}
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
          {room.takenWithFlat ? (
            <p className="text-xs text-gray-500">They have the whole of {room.flat.name}</p>
          ) : stay?.owes ? (
            <p className="text-xs font-semibold text-red-600">
              {stay.settled > 0 && `${formatCurrency(stay.paid)} paid, `}
              {formatCurrency(stay.due)} to pay
            </p>
          ) : (
            (room.booking.soldOnTill || stay) && <p className="text-xs text-gray-500">Paid at the till</p>
          )}
          {room.booking.notes && <p className="mt-1 text-xs text-gray-500">{room.booking.notes}</p>}
        </div>
      )}

      {room.takenInside.length > 0 && (
        <p className="text-xs text-gray-600">
          {room.takenInside.join(", ")} {room.takenInside.length === 1 ? "has a guest" : "have guests"}, so the flat can&apos;t be let whole now. The other rooms can.
        </p>
      )}

      {next && !room.takenWithFlat && (
        <p className="text-xs text-gray-600">
          {next.checkIn <= today ? "Arriving" : "Next"}: <span className="font-semibold">{next.guestName}</span>
          {next.roomName !== room.name && next.roomName ? ` (${next.roomName})` : ""}, {shortDay(next.checkIn)} to {shortDay(next.checkOut)}
          {next.status === "requested" && <span className="font-semibold text-amber-700"> · not confirmed yet</span>}
        </p>
      )}

      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        {stateOf(room) === "available" && (
          <button type="button" disabled={busy} onClick={() => onTake(room)} className={`btn-action-primary ${smallButton}`}>
            <LogIn className="h-3.5 w-3.5" /> Check in
          </button>
        )}
        {room.status === "reserved" && !room.takenWithFlat && (
          <button type="button" disabled={busy} onClick={() => onArrive(room)} className={`btn-action-primary ${smallButton}`}>
            <LogIn className="h-3.5 w-3.5" /> Guest has arrived
          </button>
        )}
        {room.status !== "available" && !room.takenWithFlat && (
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
  const [settingTime, setSettingTime] = useState(false);
  // The room of a guest who is leaving with something to pay
  const [owing, setOwing] = useState(null);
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
  const count = (state) => rooms.filter((room) => stateOf(room) === state).length;
  const shown = filter === "all" ? rooms : rooms.filter((room) => stateOf(room) === filter);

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
    if (leaving && room.leaving?.owes) {
      setOwing(room);
      return;
    }
    const ok = await confirm({
      title: leaving ? `Check out of ${room.name}?` : `Free ${room.name}?`,
      message: leaving ? `The room will be free for the next guest once ${guestName} leaves.` : `The room will no longer be held for ${guestName}.`,
      confirmLabel: leaving ? "Check out" : "Free the room",
      cancelLabel: "Not yet",
      tone: "warning",
    });
    if (ok) await change(room, { action: "check-out" });
  };

  return (
    <div className="page-container">
      <div className="page-content space-y-6">
        <PageHeader title="Rooms" subtitle={`Who is in each room, and who is coming next.${data ? ` Guests leave by ${timeText(data.checkOutTime)}.` : ""}`}>
          <button type="button" onClick={load} disabled={loading} className="btn-action-secondary inline-flex items-center gap-2">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          {data?.isAdmin && (
            <button type="button" onClick={() => setSettingTime(true)} className="btn-action-secondary inline-flex items-center gap-2">
              <Clock className="h-4 w-4" /> Check-out time
            </button>
          )}
          {canManage && (
            <button type="button" onClick={() => setEditing({})} className="btn-action-secondary inline-flex items-center gap-2">
              <BedDouble className="h-4 w-4" /> Add room or flat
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
                  ...Object.entries(STATES)
                    .filter(([key]) => key !== "part" || rooms.some((room) => room.isFlat))
                    .map(([key, state]) => ({ key, label: `${state.label} (${count(key)})` })),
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
          checkOutTime={data.checkOutTime}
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
          rooms={rooms}
          onClose={() => setEditing(null)}
          onSaved={({ message }) => {
            setEditing(null);
            toast({ title: "Rooms", message, tone: "success" });
            load();
          }}
        />
      )}
      {owing && (
        <BalanceForm
          room={owing}
          canRecord={canReserve}
          canLeaveUnpaid={data.isAdmin}
          onClose={() => setOwing(null)}
          onDone={(message) => {
            setOwing(null);
            toast({ title: "Rooms", message, tone: "success" });
            // The graph below has the new sale too
            setSavedCount((current) => current + 1);
            load();
          }}
        />
      )}
      {settingTime && (
        <CheckOutTimeForm
          time={data.checkOutTime}
          onClose={() => setSettingTime(false)}
          onDone={(message) => {
            setSettingTime(false);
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
