import { connectToDatabase } from "../../../lib/mongodb";
import Store from "../../../models/Store";
// Loaded so the save can fill in each location's tenders and categories. On Vercel
// this route runs on its own, so without these imports Mongoose doesn't know the
// models and the save fails with "Schema hasn't been registered for model Tender".
import "@/models/Tender";
import "@/models/Category";
import { ObjectId } from "mongodb";
import { authMiddleware, isAdmin, isStaff } from "@/lib/auth-middleware";
import { renameLocationReferences } from "@/lib/locationRename";

const PUBLIC_SITES = ["", "store", "hotel"];
const CONTACT_FIELDS = ["address", "phone", "email", "code", "qrUrl", "qrDataUrl"];

const clean = (value, max = 500) => String(value ?? "").trim().slice(0, max);

/**
 * PUT /api/setup/update-location?locationId=...
 *
 * Edits one location in place. The location id never changes, so tills, stock
 * movements, sales and the website keep pointing at it. Only fields that are
 * sent are changed (a form that doesn't send the QR fields leaves them alone).
 *
 * Renaming, switching a location on/off and choosing which website uses it are
 * admin-only. Renaming also updates every record that stores the location by
 * name (products, staff, sales, reports...).
 */
export default async function handler(req, res) {
  const authError = authMiddleware(req, res);
  if (authError) return authError;

  if (!isStaff(req)) {
    return res.status(403).json({ success: false, message: "Insufficient permissions" });
  }

  if (req.method !== "PUT") {
    return res.status(405).json({ message: "Method not allowed" });
  }

  try {
    await connectToDatabase();

    const { locationId } = req.query;
    const body = req.body || {};

    if (!locationId || !ObjectId.isValid(String(locationId))) {
      return res.status(400).json({ message: "Invalid location ID" });
    }

    const store = await Store.findOne({ "locations._id": new ObjectId(String(locationId)) });
    if (!store) {
      return res.status(404).json({ message: "Location not found" });
    }

    const current = store.locations.find((loc) => String(loc._id) === String(locationId));
    const updates = {};

    // Contact and receipt details
    CONTACT_FIELDS.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(body, field)) {
        updates[`locations.$.${field}`] = field === "qrDataUrl" ? String(body[field] ?? "") : clean(body[field]);
      }
    });

    // Name: admin only, required, unique
    let renamedFrom = null;
    const wantsRename =
      Object.prototype.hasOwnProperty.call(body, "name") && clean(body.name, 120) !== String(current.name || "");
    const wantsWebsiteChange =
      Object.prototype.hasOwnProperty.call(body, "publicSite") && String(body.publicSite ?? "") !== String(current.publicSite || "");
    const wantsActiveChange =
      Object.prototype.hasOwnProperty.call(body, "isActive") && Boolean(body.isActive) !== (current.isActive !== false);

    if ((wantsRename || wantsWebsiteChange || wantsActiveChange) && !isAdmin(req)) {
      return res.status(403).json({
        message: "Only an admin can rename a location, switch it on or off, or change which website uses it.",
      });
    }

    if (wantsRename) {
      const nextName = clean(body.name, 120);
      if (!nextName) {
        return res.status(400).json({ message: "Location name is required" });
      }
      const nameTaken = store.locations.some(
        (loc) => String(loc._id) !== String(locationId) && String(loc.name || "").trim().toLowerCase() === nextName.toLowerCase()
      );
      if (nameTaken) {
        return res.status(409).json({ message: `Another location is already called "${nextName}".` });
      }
      updates["locations.$.name"] = nextName;
      renamedFrom = current.name;
    }

    if (wantsWebsiteChange) {
      const publicSite = String(body.publicSite ?? "");
      if (!PUBLIC_SITES.includes(publicSite)) {
        return res.status(400).json({ message: "Website must be store, hotel or none." });
      }
      updates["locations.$.publicSite"] = publicSite;
    }

    if (wantsActiveChange) {
      updates["locations.$.isActive"] = Boolean(body.isActive);
    }

    if (Object.keys(updates).length === 0) {
      return res.status(200).json({ message: "Nothing to change", location: current });
    }

    const result = await Store.findOneAndUpdate(
      { _id: store._id, "locations._id": new ObjectId(String(locationId)) },
      { $set: updates },
      { new: true }
    ).populate("locations.tenders locations.categories");

    // One location per website: unlink any other location from the same site.
    if (wantsWebsiteChange && body.publicSite) {
      await Store.updateOne(
        { _id: store._id },
        { $set: { "locations.$[other].publicSite": "" } },
        { arrayFilters: [{ "other._id": { $ne: new ObjectId(String(locationId)) }, "other.publicSite": body.publicSite }] }
      );
    }

    let renameSummary = null;
    if (renamedFrom) {
      renameSummary = await renameLocationReferences(renamedFrom, updates["locations.$.name"]);
    }

    const updatedLocation = result.locations.find((loc) => String(loc._id) === String(locationId));

    return res.status(200).json({
      message: renamedFrom
        ? `Location renamed from "${renamedFrom}" to "${updatedLocation.name}". ${renameSummary.total} linked record(s) updated.`
        : "Location updated successfully",
      location: updatedLocation,
      renameSummary,
    });
  } catch (error) {
    console.error("Error updating location:", error);
    return res.status(500).json({
      message: "Failed to update location",
      error: error.message,
    });
  }
}
