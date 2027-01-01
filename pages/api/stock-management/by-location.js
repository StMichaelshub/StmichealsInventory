/**
 * GET  /api/stock-management/by-location  what each location has (before separate stock is on: would start with)
 * POST /api/stock-management/by-location  { separate: true | false }  turns it on or off (admin only)
 */
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware, isAdmin } from "@/lib/auth-middleware";
import { SeparateStockError, stockByLocation, turnOffSeparateStock, turnOnSeparateStock } from "@/lib/separateStock";

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ success: false, message: "Method not allowed" });

  try {
    await mongooseConnect();
    if (req.method === "POST") {
      if (!isAdmin(req)) return res.status(403).json({ success: false, message: "Only an admin can change this." });
      if (typeof req.body?.separate !== "boolean") return res.status(400).json({ success: false, message: "Say whether to turn it on or off." });
      const by = req.user?.name || req.user?.email || "Admin";
      await (req.body.separate ? turnOnSeparateStock(by) : turnOffSeparateStock(by));
    }
    res.setHeader("Cache-Control", "private, no-cache");
    return res.status(200).json({ success: true, ...(await stockByLocation()) });
  } catch (error) {
    if (error instanceof SeparateStockError) return res.status(400).json({ success: false, message: error.message });
    console.error("Stock by location error:", error);
    return res.status(500).json({ success: false, message: "Could not load the stock by location. Please try again." });
  }
}
