/**
 * Shared checks for bakery write routes.
 */
import mongoose from "mongoose";
import { authMiddleware, isStaff } from "@/lib/auth-middleware";
import { mongooseConnect } from "@/lib/mongodb";

/** Signs in, blocks viewers and connects. Returns true when the route may go on. */
export async function prepareBakeryWrite(req, res, methods) {
  const authError = authMiddleware(req, res);
  if (authError) return false;

  if (!methods.includes(req.method)) {
    res.status(405).json({ success: false, message: "Method not allowed" });
    return false;
  }
  if (!isStaff(req)) {
    res.status(403).json({ success: false, message: "View-only users can't change bakery records." });
    return false;
  }

  await mongooseConnect();
  return true;
}

/** Runs work inside a database transaction; returns what the work returns. */
export async function inTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export class BakeryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function sendBakeryError(res, error, fallback) {
  if (error instanceof BakeryError) {
    return res.status(error.status).json({ success: false, message: error.message });
  }
  console.error(fallback, error);
  return res.status(500).json({ success: false, message: fallback });
}

export const isDuplicateKey = (error, field) =>
  error?.code === 11000 && (!field || Object.prototype.hasOwnProperty.call(error?.keyPattern || {}, field));
