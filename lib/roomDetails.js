/**
 * Adding a hotel room and changing its details. A room is a product of type "room", which is where
 * the tills and the website read it: its sale price is the price for one night. A flat is one too, with
 * a price of its own and the rooms that are inside it (flatRooms).
 */
import mongoose from "mongoose";
import { calculateMarginPercent } from "@/lib/pricing";
import { findRooms, flatsAmong, getHotelLocation, isFlat, money, stayDate, stayKey } from "@/lib/hotel";
import { getTodayDateKey } from "@/lib/dateFilter";
import { sanitizeMultilineText, sanitizePlainText } from "@/lib/textSanitizers";
import { Category } from "@/models/Category";
import HotelBooking from "@/models/HotelBooking";
import Product from "@/models/Product";
import Store from "@/models/Store";

const MAX_NAME = 80;
const MAX_PRICE = 100000000;
const MAX_IMAGES = 10;
const MAX_PROPERTIES = 20;
const ROOM_CATEGORY = /^\s*rooms?\s*$/i;
// "Room 101" and "room 101" are the same room
const SAME_NAME = { locale: "en", strength: 2 };

const refuse = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const isImageUrl = (value) => typeof value === "string" && value.length <= 1000 && /^https?:\/\//i.test(value);

/** What was entered on the room form, checked and cleaned. */
function readDetails(body = {}) {
  const name = sanitizePlainText(body.name);
  if (!name) refuse("Enter the room's name.");
  if (name.length > MAX_NAME) refuse(`Keep the room's name under ${MAX_NAME} letters.`);

  const price = Number(body.price);
  if (body.price === "" || !Number.isFinite(price) || price <= 0) refuse("Enter the price for one night.");
  if (price > MAX_PRICE) refuse("That price for one night is too high.");

  const images = Array.isArray(body.images) ? body.images : [];
  if (images.length > MAX_IMAGES) refuse(`A room can have up to ${MAX_IMAGES} pictures.`);
  if (images.some((image) => !isImageUrl(image?.full))) refuse("One of the pictures didn't upload. Remove it and add it again.");

  return {
    name,
    salePriceIncTax: money(price),
    // The website shows the description, and every product must have one
    description: sanitizeMultilineText(body.description).slice(0, 3000) || name,
    images: images.map(({ full, thumb }) => ({ full, thumb: isImageUrl(thumb) ? thumb : full })),
    properties: (Array.isArray(body.properties) ? body.properties : [])
      .map((property) => ({
        propName: sanitizePlainText(property?.propName).slice(0, 60),
        propValue: sanitizePlainText(property?.propValue).slice(0, 200),
      }))
      .filter((property) => property.propName && property.propValue)
      .slice(0, MAX_PROPERTIES)
      // The admin's product form reads propName and propValue; the hotel website reads label and value
      .map((property) => ({ ...property, label: property.propName, value: property.propValue })),
  };
}

async function refuseUsedName(name, exceptId = null) {
  const other = await Product.findOne({ productType: "room", isArchived: { $ne: true }, name, ...(exceptId ? { _id: { $ne: exceptId } } : {}) })
    .collation(SAME_NAME)
    .select("name")
    .lean();
  if (other) refuse(`There's already a room called ${other.name}. Give this one another name.`, 409);
}

/**
 * The rooms chosen for a flat, checked: each is a single room that isn't in another flat. before: the
 * room being changed. A flat with a guest keeps its rooms as they are until the guest leaves.
 */
async function readFlatRooms(body, before = null) {
  if (body.flatRooms === undefined) return {};
  const chosen = [...new Set((Array.isArray(body.flatRooms) ? body.flatRooms : []).map(String))];
  const rooms = await findRooms();
  const { flatOf } = flatsAmong(rooms);
  const own = before && String(before._id);
  const now = (before?.flatRooms || []).map(String).filter((id) => rooms.some((room) => String(room._id) === id));
  if (chosen.length === now.length && chosen.every((id) => now.includes(id))) return {};

  if (before && isFlat(before) && ["reserved", "occupied"].includes(before.roomStatus)) refuse(`${before.name} has a guest. Change its rooms after they check out.`, 409);
  const flat = before && flatOf(before);
  if (chosen.length && flat) refuse(`${before.name} is inside ${flat.name}, so it can't have rooms of its own.`, 409);
  const inside = chosen.map((id) => rooms.find((room) => String(room._id) === id) || refuse("One of the flat's rooms wasn't found. Refresh and try again.", 404));
  for (const room of inside) {
    const other = flatOf(room);
    if (String(room._id) === own) refuse("A flat can't be inside itself.");
    if (isFlat(room)) refuse(`${room.name} is a whole flat, so it can't be inside another.`);
    if (other && String(other._id) !== own) refuse(`${room.name} is already in ${other.name}. Take it out of there first.`, 409);
  }

  // The flat and a room joining it may have been given to different guests for the same nights
  if (before && inside.length) {
    const stays = await HotelBooking.find({ status: "confirmed", roomProduct: { $in: [before._id, ...inside.map((room) => room._id)] }, checkOutDate: { $gt: stayDate(getTodayDateKey()) } })
      .select("roomProduct roomName guestName checkInDate checkOutDate")
      .lean();
    for (const stay of stays.filter((entry) => String(entry.roomProduct) === own)) {
      const clash = stays.find((entry) => String(entry.roomProduct) !== own && entry.checkInDate < stay.checkOutDate && entry.checkOutDate > stay.checkInDate);
      if (clash) refuse(`${stay.guestName} has booked ${before.name}, and ${clash.guestName} has booked ${clash.roomName} for some of the same nights (from ${stayKey(clash.checkInDate)}). Move one of them first.`, 409);
    }
  }
  return { flatRooms: inside.map((room) => room._id) };
}

/** The category the other rooms are in, else the one called Rooms. Made, for the Hotel, when there is none. */
async function findRoomCategory(location) {
  const used = new Map();
  for (const { category } of await findRooms()) {
    if (mongoose.Types.ObjectId.isValid(String(category || ""))) used.set(category, (used.get(category) || 0) + 1);
  }
  const [most] = [...used].sort((a, b) => b[1] - a[1])[0] || [];
  if (most && (await Category.exists({ _id: most }))) return String(most);

  const named = await Category.findOne({ name: ROOM_CATEGORY }).select("_id").lean();
  if (named) return String(named._id);
  const made = await Category.create({ name: "Rooms", isStockManaged: false, locations: [location.name] });
  await Store.updateOne({ "locations._id": location._id }, { $addToSet: { "locations.$.categories": made._id } });
  return String(made._id);
}

export async function createRoom(body) {
  const details = readDetails(body);
  const location = await getHotelLocation();
  if (!location) refuse("There's no Hotel location. Add one in Setup first.");
  await refuseUsedName(details.name);
  const flat = await readFlatRooms(body);
  const room = await Product.create({
    ...details,
    ...flat,
    costPrice: 0,
    margin: calculateMarginPercent(0, details.salePriceIncTax, 0),
    category: await findRoomCategory(location),
    productType: "room",
    roomStatus: "available",
    currentBooking: null,
    isStockManaged: false,
    quantity: 0,
    locations: [location.name],
  });
  return room.toObject();
}

/**
 * Saves a room's new details. Only the details: who is in the room is left alone, and reservations
 * already made keep the price they were made at.
 */
export async function updateRoom(before, body) {
  const details = readDetails(body);
  const renamed = details.name !== before.name;
  if (renamed) await refuseUsedName(details.name, before._id);
  const flat = await readFlatRooms(body, before);

  const room = await Product.findOneAndUpdate(
    { _id: before._id },
    {
      $set: {
        ...details,
        ...flat,
        margin: Math.round(calculateMarginPercent(before.costPrice, details.salePriceIncTax, before.taxRate) * 100) / 100,
      },
    },
    { new: true }
  ).lean();
  if (!room) refuse("That room wasn't found.", 404);

  if (renamed) {
    // Some website reservations only carry the room's name, so tie them to the room before it is lost.
    // Reservations still to come then show the new name; past ones keep the name they were made under.
    await HotelBooking.updateMany({ roomProduct: null, roomName: before.name }, { $set: { roomProduct: room._id } }).collation(SAME_NAME);
    await HotelBooking.updateMany({ roomProduct: room._id, status: { $in: ["requested", "confirmed"] } }, { $set: { roomName: room.name } });
  }
  return room;
}
