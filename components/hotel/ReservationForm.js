/**
 * New reservation: a room stay or a table, taken by phone or at the desk. The website adds its own
 * requests; these are saved as confirmed unless "to be confirmed" is chosen.
 */
import { useEffect, useMemo, useState } from "react";
import { formatCurrency } from "@/lib/format";
import { getTodayDateKey } from "@/lib/dateFilter";
import { Field, Modal, callHotelApi, plural, shiftDay, shortDay } from "@/components/hotel/shared";

const nightsBetween = (from, to) => (from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 86400000) : 0);

export default function ReservationForm({ onClose, onSaved, startRoomId = "" }) {
  const today = getTodayDateKey();
  const [kind, setKind] = useState("stay");
  const [rooms, setRooms] = useState([]);
  const [form, setForm] = useState({
    roomId: startRoomId,
    checkInDate: today,
    checkOutDate: shiftDay(today, 1),
    roomRate: "",
    adults: "1",
    children: "0",
    reservationDate: today,
    reservationTime: "19:00",
    partySize: "2",
    areaPreference: "",
    occasion: "",
    guestName: "",
    phone: "",
    email: "",
    specialRequests: "",
    status: "confirmed",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (changes) => setForm((current) => ({ ...current, ...changes }));

  useEffect(() => {
    callHotelApi("/api/hotel/rooms")
      .then((data) => setRooms(data.rooms))
      .catch(() => setError("The rooms could not be loaded. Close this and try again."));
  }, []);

  const room = rooms.find((entry) => entry._id === form.roomId);
  const nights = Math.max(0, nightsBetween(form.checkInDate, form.checkOutDate));
  const rate = form.roomRate === "" ? room?.rate || 0 : Number(form.roomRate) || 0;

  // What is already booked in the chosen room on these dates
  const clash = useMemo(
    () =>
      [...(room?.upcoming || []), ...(room?.related || [])].find((stay) => stay.status === "confirmed" && stay.checkIn < form.checkOutDate && stay.checkOut > form.checkInDate),
    [room, form.checkInDate, form.checkOutDate]
  );

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      onSaved(await callHotelApi("/api/hotel/reservations", { ...form, kind }));
    } catch (saveError) {
      setError(saveError.message);
      setSaving(false);
    }
  };

  const input = (key, props = {}) => (
    <input className="form-input" value={form[key]} onChange={(event) => set({ [key]: event.target.value })} {...props} />
  );

  return (
    <Modal title="New reservation" subtitle="For guests who call or come to the desk." onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-gray-100 p-1">
          {[
            { key: "stay", label: "Room stay" },
            { key: "table", label: "Lounge table" },
          ].map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => setKind(option.key)}
              aria-pressed={kind === option.key}
              className={`rounded-lg py-2 text-sm font-semibold ${kind === option.key ? "bg-white text-gray-900 shadow-sm" : "text-gray-600"}`}
            >
              {option.label}
            </button>
          ))}
        </div>

        {kind === "stay" ? (
          <>
            <Field label="Room">
              <select required className="form-select" value={form.roomId} onChange={(event) => set({ roomId: event.target.value, roomRate: "" })}>
                <option value="">Choose a room</option>
                {rooms.map((entry) => (
                  <option key={entry._id} value={entry._id}>
                    {entry.name}
                    {entry.isFlat ? " (whole flat)" : ""} · {formatCurrency(entry.rate, { maximumFractionDigits: 0, minimumFractionDigits: 0 })} a night
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Check-in">
                {input("checkInDate", {
                  type: "date",
                  required: true,
                  min: today,
                  onChange: (event) => {
                    const checkInDate = event.target.value;
                    if (!checkInDate) return;
                    set({ checkInDate, ...(form.checkOutDate <= checkInDate ? { checkOutDate: shiftDay(checkInDate, 1) } : {}) });
                  },
                })}
              </Field>
              <Field label="Check-out">{input("checkOutDate", { type: "date", required: true, min: shiftDay(form.checkInDate, 1) })}</Field>
              <Field label="Adults">{input("adults", { type: "number", min: 1 })}</Field>
              <Field label="Children">{input("children", { type: "number", min: 0 })}</Field>
              <Field label="Rate a night (₦)" hint={room ? `The room's price is ${formatCurrency(room.rate)}.` : undefined}>
                {input("roomRate", { type: "number", min: 0, placeholder: room ? String(room.rate) : "" })}
              </Field>
              <div className="self-start rounded-xl bg-gray-50 px-4 py-3 text-sm text-gray-700 sm:mt-6">
                {plural(nights, "night")}
                <span className="block text-lg font-bold text-gray-900">{formatCurrency(rate * nights)}</span>
              </div>
            </div>
            {clash && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {clash.roomName || room.name} is already booked for {clash.guestName}, {shortDay(clash.checkIn)} to {shortDay(clash.checkOut)}. Choose other
                dates or another room.
              </p>
            )}
          </>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date">{input("reservationDate", { type: "date", required: true, min: today })}</Field>
            <Field label="Time">{input("reservationTime", { type: "time", required: true })}</Field>
            <Field label="People">{input("partySize", { type: "number", required: true, min: 1 })}</Field>
            <Field label="Area (optional)">{input("areaPreference")}</Field>
            <Field label="Occasion (optional)">{input("occasion")}</Field>
          </div>
        )}

        <div className="grid gap-4 border-t border-gray-100 pt-4 sm:grid-cols-2">
          <Field label="Guest's name">{input("guestName", { required: true })}</Field>
          <Field label="Phone">{input("phone", { required: true, type: "tel" })}</Field>
          <Field label="Email (optional)" hint={form.status === "confirmed" ? "If you enter one, the guest gets a confirmation email." : undefined}>
            {input("email", { type: "email" })}
          </Field>
          <Field label="Save as">
            <select className="form-select" value={form.status} onChange={(event) => set({ status: event.target.value })}>
              <option value="confirmed">Confirmed</option>
              <option value="requested">To be confirmed</option>
            </select>
          </Field>
        </div>
        <Field label="Notes (optional)">
          <textarea rows={2} className="form-input" value={form.specialRequests} onChange={(event) => set({ specialRequests: event.target.value })} />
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
          <button type="submit" disabled={saving || (kind === "stay" && Boolean(clash))} className="btn-action-primary disabled:opacity-50">
            {saving ? "Saving…" : "Save reservation"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
