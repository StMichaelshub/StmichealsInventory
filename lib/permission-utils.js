// Permissions saved before a section was renamed or split, and what they count as now
const PERMISSION_ALIASES = {
  "expenses.expenses": ["expenses.entry"],
  // The Hotel section: hotel reservations and hotel products used to be under Manage
  "manage.hotel-reservations": ["hotel.reservations", "hotel.rooms", "hotel.guests"],
  "manage.orders": ["hotel.reservations", "hotel.rooms", "hotel.guests"],
  "manage.products": ["hotel.products"],
};

export function normalizePermissions(permissions = []) {
  const normalized = new Set();

  (Array.isArray(permissions) ? permissions : []).forEach((permission) => {
    if (!permission) return;

    normalized.add(permission);

    (PERMISSION_ALIASES[permission] || []).forEach((alias) => normalized.add(alias));
  });

  return Array.from(normalized);
}

export function normalizeAuthUser(user) {
  if (!user) return null;

  return {
    ...user,
    permissions: normalizePermissions(user.permissions),
  };
}