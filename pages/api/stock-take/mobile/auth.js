/**
 * /api/stock-take/mobile/auth: signing in on a phone to count one stock take.
 *
 * GET  ?stockTakeId=…              the staff who can count it: those who work at its location
 * POST { stockTakeId, staffId, pin }   checks the till PIN and gives a sign-in for that count only
 */
import bcrypt from "bcryptjs";
import { isValidObjectId } from "mongoose";
import { mongooseConnect } from "@/lib/mongodb";
import Staff from "@/models/Staff";
import StockTake from "@/models/StockTake";
import { createToken } from "@/lib/jwt";
import { normalizeStaffRole } from "@/lib/pos-permissions";
import { LOCKED_MESSAGE, attemptSucceeded, takeAttempt } from "@/lib/loginAttempts";
import { worksAt } from "@/lib/staffLocation";
import { isOpenCount } from "@/lib/stockTakeCounts";
import { MOBILE_SCOPE, answerMobile, seesSystemQty } from "@/lib/stockTakeMobile";
import { StockTakeError, loadLocations, locationOf } from "@/lib/stockTakeServer";

const STAFF_FIELDS = "name role location locationName locationId isActive";

/** Names are only given out for a real count that is still open, so an old link shows nothing. */
async function openStockTake(id) {
  const stockTake = isValidObjectId(id)
    ? await StockTake.findById(id).select("reference title locationId locationName status").lean()
    : null;
  if (!stockTake) throw new StockTakeError("This stock take link is not valid.", 404);
  if (!isOpenCount(stockTake)) throw new StockTakeError("This stock take is no longer open for counting.", 400, { closed: true });
  return stockTake;
}

async function matches(pin, stored) {
  if (!stored) return false;
  try {
    return await bcrypt.compare(pin, stored);
  } catch {
    return false; // not a bcrypt hash
  }
}

/** The PIN as the till checks it. A PIN still stored readable is accepted once and stored hashed. */
async function verifyPin(member, pin) {
  if ((await matches(pin, member.password)) || (await matches(pin, member.pin))) return true;
  if (pin !== member.password && pin !== member.pin) return false;
  const hashed = await bcrypt.hash(pin, 10);
  await Staff.updateOne({ _id: member._id }, { $set: { password: hashed, ...(member.pin ? { pin: hashed } : {}) } }, { strict: false });
  return true;
}

async function listStaff(req, res) {
  const stockTake = await openStockTake(req.query.stockTakeId);
  const [locations, staff] = await Promise.all([
    loadLocations(),
    Staff.find({ isActive: { $ne: false } }).select(STAFF_FIELDS).sort({ name: 1 }).lean(),
  ]);
  const here = locationOf(stockTake, locations);
  return res.status(200).json({
    success: true,
    staff: staff.filter((member) => worksAt(member, here, locations)).map((member) => ({ _id: member._id, name: member.name })),
    stockTake: { reference: stockTake.reference, title: stockTake.title, locationName: here.name },
  });
}

async function signIn(req, res) {
  const { stockTakeId, staffId, pin } = req.body || {};
  if (typeof staffId !== "string" || !isValidObjectId(staffId)) throw new StockTakeError("Select your name to continue.");
  if (typeof pin !== "string" || !/^\d{4}$/.test(pin)) throw new StockTakeError("The PIN is 4 digits.");
  const stockTake = await openStockTake(stockTakeId);

  const [locations, member] = await Promise.all([
    loadLocations(),
    Staff.findOne({ _id: staffId, isActive: { $ne: false } }).select(`${STAFF_FIELDS} +password pin`).lean(),
  ]);
  if (!member || !worksAt(member, locationOf(stockTake, locations), locations)) {
    throw new StockTakeError("You are not on the list for this count. Ask an admin.", 403);
  }

  if (!(await takeAttempt(staffId, req))) throw new StockTakeError(LOCKED_MESSAGE, 429);
  if (!(await verifyPin(member, pin))) throw new StockTakeError("That PIN is not right.", 401);
  await attemptSucceeded(staffId, req);

  const session = {
    scope: MOBILE_SCOPE,
    staffId: String(member._id),
    staffName: member.name,
    role: normalizeStaffRole(member.role),
    stockTakeId: String(stockTake._id),
  };
  return res.status(200).json({
    success: true,
    token: createToken(session, "12h"),
    staff: { _id: member._id, name: member.name },
    seesSystemQty: seesSystemQty(session),
  });
}

export default function handler(req, res) {
  return answerMobile(res, "sign-in", async () => {
    if (!["GET", "POST"].includes(req.method)) throw new StockTakeError("Method not allowed", 405);
    await mongooseConnect();
    return req.method === "GET" ? listStaff(req, res) : signIn(req, res);
  });
}
