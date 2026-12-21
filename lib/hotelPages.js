/**
 * The pages of the Hotel section, in menu order, and the permission each one needs.
 * Used by the menu, the page guard and the first page after sign-in.
 */
export const HOTEL_PAGES = [
  { href: "/hotel", label: "Overview", permissions: ["hotel.reservations", "hotel.rooms", "hotel.report"] },
  { href: "/hotel/reservations", label: "Hotel Reservations", permissions: ["hotel.reservations"] },
  { href: "/hotel/rooms", label: "Rooms", permissions: ["hotel.rooms"] },
  { href: "/hotel/products", label: "Hotel Products", permissions: ["hotel.products"] },
  { href: "/hotel/guests", label: "Guests", permissions: ["hotel.guests"] },
  { href: "/hotel/report", label: "Hotel Report", permissions: ["hotel.report"] },
];
