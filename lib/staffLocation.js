/**
 * Where staff work, by the same rule as the till (its src/lib/staffLocation.js). The Staff page saves
 * the location's name; older records have a locationName or locationId instead. Staff with none, or
 * with one that no longer exists, work at every location, and so do admins.
 */
import { normalizeStaffRole } from "@/lib/pos-permissions";

const token = (value) => String(value || "").trim().toLowerCase();

/** The location a staff member is assigned to, or null for every location. */
export function assignedLocation(member, locations = []) {
  if (!member || normalizeStaffRole(member.role) === "admin") return null;
  const assigned = token(member.location ?? member.locationName ?? member.locationId);
  return (assigned && locations.find((location) => [location._id, location.name].some((value) => token(value) === assigned))) || null;
}

/** Whether a staff member works at a location ({ _id, name }). */
export function worksAt(member, location, locations) {
  const assigned = assignedLocation(member, locations);
  return !assigned || !location?._id || token(assigned._id) === token(location._id);
}
