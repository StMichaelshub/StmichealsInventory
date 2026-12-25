/**
 * GET /api/hotel/report?from=YYYY-MM-DD&to=YYYY-MM-DD&by=hour|day|week|month
 * The hotel report; the figures are worked out in lib (lib/hotelReport).
 */
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware } from "@/lib/auth-middleware";
import { buildHotelReport } from "@/lib/hotelReport";

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (req.method !== "GET") return res.status(405).json({ success: false, message: "Method not allowed" });

  try {
    await mongooseConnect();
    const report = await buildHotelReport({ from: req.query.from, to: req.query.to, by: req.query.by, compare: true });
    return res.status(200).json({ success: true, ...report });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
    console.error("Hotel report error:", error);
    return res.status(500).json({ success: false, message: "Could not build the hotel report." });
  }
}
