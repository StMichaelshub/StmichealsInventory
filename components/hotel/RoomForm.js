/**
 * Add a room, or change one: its name, price for one night, pictures, what the website says about it,
 * and whether it is a whole flat with other rooms inside it. room: the room to change; leave it out to
 * add one. rooms: every room there is.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ImagePlus, Loader2, Plus, Star, Trash2 } from "lucide-react";
import { Field, Modal, callHotelApi, plural } from "@/components/hotel/shared";
import { discardImages } from "@/lib/discardUploads";
import { formatCurrency } from "@/lib/format";
import { clearCache } from "@/lib/useIndexedDBCache";

const MAX_IMAGES = 10;
// The two details the website has a place for, under any of the names it knows them by
const SLEEPS = { label: "Occupancy", names: ["occupancy", "guests", "sleeps"] };
const BED = { label: "Bed type", names: ["bed", "bedding", "bed type"] };

const toRow = (property) => ({ propName: property.propName ?? property.label ?? "", propValue: property.propValue ?? property.value ?? "" });
const isDetail = (row, detail) => detail.names.includes(row.propName.trim().toLowerCase());

// Photos straight from a phone can be too big to send, and are made this small on the server anyway
const BIG_FILE = 1500000;
const LONGEST_SIDE = 1600;

async function shrinkPhoto(file) {
  if (file.size <= BIG_FILE) return file;
  try {
    const photo = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, LONGEST_SIDE / Math.max(photo.width, photo.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(photo.width * scale);
    canvas.height = Math.round(photo.height * scale);
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(photo, 0, 0, canvas.width, canvas.height);
    photo.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

async function uploadPhoto(file) {
  const form = new FormData();
  form.append("file", await shrinkPhoto(file));
  const response = await fetch("/api/upload", { method: "POST", body: form });
  const data = await response.json().catch(() => ({}));
  return response.ok ? data.links?.[0] || null : null;
}

export default function RoomForm({ room, rooms = [], onClose, onSaved }) {
  const saved = (room?.properties || []).map(toRow);
  const [form, setForm] = useState({
    name: room?.name || "",
    price: room?.rate ? String(room.rate) : "",
    description: room?.description || "",
    sleeps: saved.find((row) => isDetail(row, SLEEPS))?.propValue || "",
    bed: saved.find((row) => isDetail(row, BED))?.propValue || "",
  });
  const [details, setDetails] = useState(saved.filter((row) => !isDetail(row, SLEEPS) && !isDetail(row, BED)));
  const [flat, setFlat] = useState(Boolean(room?.isFlat));
  const [inside, setInside] = useState((room?.inside || []).map((entry) => entry._id));
  const [images, setImages] = useState(room?.images || []);
  const [uploading, setUploading] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Pictures uploaded here and not saved yet: they are deleted again if they are taken off or the form is left
  const unsaved = useRef([]);
  const open = useRef(true);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      discardImages(unsaved.current);
      unsaved.current = [];
    };
  }, []);

  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const setDetail = (index, key) => (event) => setDetails(details.map((row, at) => (at === index ? { ...row, [key]: event.target.value } : row)));

  const addPhotos = async (event) => {
    const space = MAX_IMAGES - images.length - uploading;
    const chosen = [...event.target.files];
    event.target.value = "";
    const files = chosen.slice(0, Math.max(0, space));
    setError(chosen.length > files.length ? `A room can have up to ${MAX_IMAGES} pictures.` : "");
    if (files.length === 0) return;
    setUploading((count) => count + files.length);
    const failed = [];
    // One after the other, so they stay in the order they were chosen
    for (const file of files) {
      const image = await uploadPhoto(file).catch(() => null);
      if (image && !open.current) {
        discardImages(image);
      } else if (image) {
        unsaved.current.push(image);
        setImages((current) => [...current, image]);
      } else {
        failed.push(file.name);
      }
      setUploading((count) => count - 1);
    }
    if (failed.length) setError(`${plural(failed.length, "picture")} could not be uploaded: ${failed.join(", ")}. Try again, or use another picture.`);
  };

  const removePhoto = (image) => {
    setImages(images.filter((entry) => entry !== image));
    // One that is already saved goes when the room is saved without it
    if (unsaved.current.includes(image)) {
      unsaved.current = unsaved.current.filter((entry) => entry !== image);
      discardImages(image);
    }
  };

  const save = async (event) => {
    event.preventDefault();
    if (details.some((row) => Boolean(row.propName.trim()) !== Boolean(row.propValue.trim()))) {
      setError("Each of the other details needs both its name and what it is, for example View and Garden.");
      return;
    }
    if (flat && inside.length === 0) {
      setError("Choose the rooms inside the flat.");
      return;
    }
    setSaving(true);
    setError("");
    const body = {
      flatRooms: flat ? inside : [],
      name: form.name,
      price: form.price,
      description: form.description,
      images,
      properties: [{ propName: SLEEPS.label, propValue: form.sleeps }, { propName: BED.label, propValue: form.bed }, ...details],
    };
    try {
      const data = room
        ? await callHotelApi("/api/hotel/rooms", { ...body, roomId: room._id }, "PUT")
        : await callHotelApi("/api/hotel/rooms", { ...body, action: "create" });
      unsaved.current = [];
      // The product lists keep a copy in the browser
      await Promise.allSettled([clearCache("products_cache"), clearCache("stock_products_cache")]);
      sessionStorage.setItem("products:refresh", "1");
      onSaved(data);
    } catch (saveError) {
      setError(saveError.message);
      setSaving(false);
    }
  };

  const price = Number(form.price) || 0;
  const others = rooms.filter((entry) => entry._id !== room?._id && !entry.isFlat);
  const close = () => !saving && onClose();
  return (
    <Modal
      keepOpen
      title={room ? `Edit ${room.name}` : flat ? "Add a flat" : "Add a room"}
      subtitle={room ? "Changes show on the tills and the hotel website." : "The room can be sold on the tills and booked on the hotel website."}
      onClose={close}
    >
      <form onSubmit={save} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={flat ? "Flat name" : "Room name"}>
            <input className="form-input" value={form.name} onChange={set("name")} required maxLength={80} placeholder="Room 101" autoFocus={!room} />
          </Field>
          <Field
            label="Price a night (₦)"
            hint={room ? "Reservations already made keep their price." : price > 0 ? `${formatCurrency(price)} a night` : undefined}
          >
            <input className="form-input" type="number" inputMode="decimal" min="1" step="any" value={form.price} onChange={set("price")} required placeholder="25000" />
          </Field>
        </div>

        {room?.flat ? (
          <p className="rounded-lg bg-gray-50 px-4 py-3 text-sm text-gray-700">
            This room is inside <span className="font-semibold">{room.flat.name}</span>. It can be let on its own while nobody has the whole flat.
          </p>
        ) : (
          <div className="rounded-lg border border-gray-200 px-4 py-3">
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" checked={flat} onChange={(event) => setFlat(event.target.checked)} className="mt-0.5 h-5 w-5 rounded border-gray-300 text-sky-600" />
              <span className="text-sm">
                <span className="block font-semibold text-gray-900">This is a whole flat with rooms inside it</span>
                <span className="block text-gray-600">
                  A guest who takes the flat takes every room in it, at the flat&apos;s own price. While one of its rooms has a guest, the flat can&apos;t be let whole, but the
                  other rooms can.
                </span>
              </span>
            </label>
            {flat && (
              <div className="mt-3 border-t border-gray-100 pt-3">
                <p className="text-sm font-medium text-gray-700">
                  Rooms inside <span className="font-normal text-gray-500">({inside.length} chosen)</span>
                </p>
                {others.length === 0 && <p className="mt-1 text-sm text-gray-600">Add the single rooms first, then choose them here.</p>}
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {others.map((entry) => {
                    const elsewhere = entry.flat && entry.flat._id !== room?._id;
                    return (
                      <label key={entry._id} className={`flex items-center gap-2 text-sm ${elsewhere ? "text-gray-500" : "cursor-pointer text-gray-800"}`}>
                        <input
                          type="checkbox"
                          disabled={elsewhere}
                          checked={inside.includes(entry._id)}
                          onChange={(event) => setInside(event.target.checked ? [...inside, entry._id] : inside.filter((id) => id !== entry._id))}
                          className="h-4 w-4 rounded border-gray-300 text-sky-600"
                        />
                        {entry.name}
                        {elsewhere && ` (in ${entry.flat.name})`}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <div>
          <p className="text-sm font-medium text-gray-700">
            Pictures <span className="font-normal text-gray-500">({images.length} of {MAX_IMAGES})</span>
          </p>
          <div className="mt-2 grid grid-cols-3 gap-3 sm:grid-cols-4">
            {images.map((image, index) => (
              <div key={image.full} className="relative overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
                <img src={image.thumb || image.full} alt={`Picture ${index + 1}`} className="aspect-square w-full object-cover" />
                {index === 0 && <span className="absolute left-1.5 top-1.5 rounded bg-sky-600 px-1.5 py-0.5 text-[11px] font-semibold text-white">Main</span>}
                <div className="flex justify-between border-t border-gray-200 bg-white">
                  <button
                    type="button"
                    onClick={() => setImages([image, ...images.filter((entry) => entry !== image)])}
                    disabled={index === 0}
                    title="Make this the main picture"
                    aria-label={`Make picture ${index + 1} the main one`}
                    className="flex-1 p-2 text-gray-600 hover:bg-sky-50 hover:text-sky-700 disabled:cursor-default disabled:text-sky-600 disabled:hover:bg-white"
                  >
                    <Star className="mx-auto h-4 w-4" fill={index === 0 ? "currentColor" : "none"} />
                  </button>
                  <button
                    type="button"
                    onClick={() => removePhoto(image)}
                    title="Remove this picture"
                    aria-label={`Remove picture ${index + 1}`}
                    className="flex-1 border-l border-gray-200 p-2 text-gray-600 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="mx-auto h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
            {images.length + uploading < MAX_IMAGES && (
              <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-gray-300 bg-gray-50 p-2 text-center text-xs font-medium text-gray-600 hover:border-sky-400 hover:bg-sky-50 hover:text-sky-700">
                <ImagePlus className="h-5 w-5" /> Add pictures
                <input type="file" accept="image/*" multiple className="sr-only" onChange={addPhotos} />
              </label>
            )}
            {uploading > 0 && (
              <div role="status" className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-gray-200 text-xs text-gray-600">
                <Loader2 className="h-5 w-5 animate-spin text-sky-600" /> Uploading {uploading}
              </div>
            )}
          </div>
          <p className="mt-1.5 text-xs text-gray-500">The main picture is the one guests see first. Press a star to change it.</p>
        </div>

        <Field label="Description" hint="Shown on the hotel website. Left empty, it shows the room's name.">
          <textarea rows={3} className="form-input" value={form.description} onChange={set("description")} maxLength={3000} />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Sleeps (optional)">
            <input className="form-input" value={form.sleeps} onChange={set("sleeps")} maxLength={200} placeholder="2 guests" />
          </Field>
          <Field label="Bed (optional)">
            <input className="form-input" value={form.bed} onChange={set("bed")} maxLength={200} placeholder="King-size bed" />
          </Field>
        </div>

        <div>
          <p className="text-sm font-medium text-gray-700">Other details (optional)</p>
          {details.map((row, index) => (
            <div key={index} className="mt-2 flex items-center gap-2">
              <input className="form-input text-sm" value={row.propName} onChange={setDetail(index, "propName")} maxLength={60} placeholder="View" aria-label={`Detail ${index + 1} name`} />
              <input className="form-input text-sm" value={row.propValue} onChange={setDetail(index, "propValue")} maxLength={200} placeholder="Garden" aria-label={`Detail ${index + 1}`} />
              <button
                type="button"
                onClick={() => setDetails(details.filter((_, at) => at !== index))}
                aria-label={`Remove detail ${index + 1}`}
                className="shrink-0 rounded-lg p-2 text-gray-500 hover:bg-red-50 hover:text-red-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setDetails([...details, { propName: "", propValue: "" }])}
            className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-sky-700 hover:underline"
          >
            <Plus className="h-4 w-4" /> Add a detail
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-4">
          {room && (
            <p className="mr-auto text-xs text-gray-500">
              To stop using this room, archive it in{" "}
              <Link href="/hotel/products" className="font-semibold text-sky-700 hover:underline">
                Hotel Products
              </Link>
              .
            </p>
          )}
          <button type="button" onClick={close} disabled={saving} className="btn-action-secondary disabled:opacity-50">
            Cancel
          </button>
          <button type="submit" disabled={saving || uploading > 0} className="btn-action-primary disabled:opacity-50">
            {saving ? "Saving…" : uploading > 0 ? "Uploading…" : room ? "Save changes" : "Add room"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
