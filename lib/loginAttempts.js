/**
 * Limits PIN tries on the phone counter: a 4-digit PIN has only 10,000 possibilities.
 *
 * Kept in the database, because the site runs on several servers at once and each would have had its
 * own count. A try is counted before the PIN is checked, so many sent at the same moment cannot slip
 * past the limit. It is counted per person from one address (so a guesser cannot lock the real person
 * out from elsewhere), per person overall, and per address overall (one PIN tried on everybody).
 */
import LoginAttempt from "@/models/LoginAttempt";

const WINDOW_MS = 30 * 60 * 1000;
const LIMITS = { person: 20, address: 40, personAtAddress: 5 };

export const LOCKED_MESSAGE = "Too many wrong PINs. Try again in 30 minutes.";

function clientAddress(req) {
  return String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || "unknown";
}

function keysFor(account, req) {
  const address = clientAddress(req);
  return { person: `pin:${account}`, address: `pin-from:${address}`, personAtAddress: `pin:${account}:${address}` };
}

/** Counts this try. False when there have been too many: do not check the PIN then. */
export async function takeAttempt(account, req) {
  const keys = keysFor(account, req);
  const now = new Date();
  await LoginAttempt.deleteMany({ _id: { $in: Object.values(keys) }, expiresAt: { $lte: now } });
  const rows = await Promise.all(
    Object.entries(keys).map(async ([limit, _id]) => {
      const row = await LoginAttempt.findOneAndUpdate(
        { _id },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(now.getTime() + WINDOW_MS) } },
        { upsert: true, new: true }
      ).lean();
      return row.count <= LIMITS[limit];
    })
  );
  return rows.every(Boolean);
}

/** The PIN was right, so this try does not count. Other people's wrong tries still do. */
export async function attemptSucceeded(account, req) {
  const keys = keysFor(account, req);
  await Promise.all([
    LoginAttempt.deleteOne({ _id: keys.personAtAddress }),
    LoginAttempt.updateMany({ _id: { $in: [keys.person, keys.address] } }, { $inc: { count: -1 } }),
  ]);
}
