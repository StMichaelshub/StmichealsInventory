/**
 * GET /api/bakery/report?from=YYYY-MM-DD&to=YYYY-MM-DD
 * The bakery report; the figures are worked out in lib (lib/bakeryReport).
 */
import { mongooseConnect } from "@/lib/mongodb";
import { authMiddleware } from "@/lib/auth-middleware";
import { buildBakeryReport } from "@/lib/bakeryReport";

export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;
  if (req.method !== "GET") return res.status(405).json({ success: false, message: "Method not allowed" });

  try {
    await mongooseConnect();
    const report = await buildBakeryReport({ from: req.query.from, to: req.query.to });
    return res.status(200).json({ success: true, ...report });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
    console.error("Bakery report error:", error);
    return res.status(500).json({ success: false, message: "Could not build the bakery report." });
  }
}
