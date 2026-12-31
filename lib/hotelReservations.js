/**
 * Hotel reservations as the admin app shows them, and the emails guests get when one changes.
 */
import { createHotelEmailHtml, HOTEL_BRAND_NAME } from "@/lib/hotelEmailTemplates";
import { stayMoney } from "@/lib/hotel";
import { createMailTransport, getMailFromAddress } from "@/lib/mail";
import Store from "@/models/Store";

export function serializeStayReservation(reservation) {
  const till = stayMoney(reservation);
  return {
    _id: String(reservation._id),
    kind: "stay",
    reference: String(reservation._id),
    guestName: reservation.guestName,
    email: reservation.email,
    phone: reservation.phone,
    status: reservation.status,
    roomName: reservation.roomName || "Any available room",
    checkInDate: reservation.checkInDate,
    checkOutDate: reservation.checkOutDate,
    nights: reservation.nights,
    roomRate: reservation.roomRate || 0,
    totalAmount: reservation.totalAmount || 0,
    adults: reservation.adults,
    children: reservation.children,
    preferredArrivalTime: reservation.preferredArrivalTime,
    specialRequests: reservation.specialRequests,
    completedAt: reservation.completedAt,
    transactionId: reservation.transactionId ? String(reservation.transactionId) : null,
    paidAtTill: till.paid,
    hasTillSales: Boolean(reservation.tillSales?.length),
    owes: till.owes,
    due: till.due,
    fromTill: reservation.source === "till",
    unpaidReason: reservation.unpaidReason || "",
    createdAt: reservation.createdAt,
    updatedAt: reservation.updatedAt,
  };
}

export function serializeTableReservation(reservation) {
  return {
    _id: String(reservation._id),
    kind: "table",
    reference: String(reservation._id),
    guestName: reservation.guestName,
    email: reservation.email,
    phone: reservation.phone,
    status: reservation.status,
    reservationDate: reservation.reservationDate,
    reservationTime: reservation.reservationTime,
    partySize: reservation.partySize,
    areaPreference: reservation.areaPreference,
    occasion: reservation.occasion,
    specialRequests: reservation.specialRequests,
    createdAt: reservation.createdAt,
    updatedAt: reservation.updatedAt,
  };
}

function getStatusEmailContent({ kind, reservation, store }) {
  const companyLabel = HOTEL_BRAND_NAME;
  const supportEmail = store?.email || process.env.EMAIL_USER || "the hotel team";
  const supportPhone = store?.storePhone || "our reservations desk";
  const guestName = reservation.guestName || "Guest";
  const titlePrefix = kind === "stay" ? "stay request" : "table reservation";
  const summaryRows =
    kind === "stay"
      ? [
          { label: "Reference", value: String(reservation._id) },
          { label: "Room", value: reservation.roomName || "Any available room" },
          {
            label: "Stay",
            value: `${reservation.checkInDate.toISOString().slice(0, 10)} to ${reservation.checkOutDate.toISOString().slice(0, 10)}`,
          },
          {
            label: "Guests",
            value: `${reservation.adults} adult${reservation.adults === 1 ? "" : "s"}${reservation.children ? `, ${reservation.children} child${reservation.children === 1 ? "" : "ren"}` : ""}`,
          },
          reservation.roomRate ? { label: "Room rate", value: `NGN ${Number(reservation.roomRate).toLocaleString()}` } : null,
          reservation.totalAmount ? { label: "Total amount", value: `NGN ${Number(reservation.totalAmount).toLocaleString()}` } : null,
          reservation.preferredArrivalTime ? { label: "Arrival", value: reservation.preferredArrivalTime } : null,
          reservation.specialRequests ? { label: "Notes", value: reservation.specialRequests } : null,
        ]
      : [
          { label: "Reference", value: String(reservation._id) },
          { label: "Date", value: reservation.reservationDate.toISOString().slice(0, 10) },
          { label: "Time", value: reservation.reservationTime },
          { label: "Party size", value: String(reservation.partySize) },
          reservation.areaPreference ? { label: "Area", value: reservation.areaPreference } : null,
          reservation.occasion ? { label: "Occasion", value: reservation.occasion } : null,
          reservation.specialRequests ? { label: "Notes", value: reservation.specialRequests } : null,
        ];
  const summaryText = summaryRows
    .filter(Boolean)
    .map((row) => `${row.label}: ${row.value}`)
    .join("\n");

  const contentByStatus = {
    confirmed: {
      subject: kind === "stay" ? `${companyLabel} stay confirmed` : `${companyLabel} table confirmed`,
      heading: kind === "stay" ? "Your stay is confirmed" : "Your table is confirmed",
      message:
        kind === "stay"
          ? `We have confirmed your ${titlePrefix}. Our team will be ready for your arrival.`
          : `We have confirmed your ${titlePrefix}. Your table has been reserved by the hotel team.`,
      color: "#059669",
    },
    completed: {
      subject: kind === "stay" ? "Your hotel stay has been completed" : "Your lounge reservation has been completed",
      heading: kind === "stay" ? "Your stay is marked completed" : "Your reservation is marked completed",
      message:
        kind === "stay"
          ? `Your ${titlePrefix} has been marked as completed. Thank you for staying with ${companyLabel}.`
          : `Your ${titlePrefix} has been marked as completed. Thank you for dining with ${companyLabel}.`,
      color: "#1d4ed8",
    },
    cancelled: {
      subject: kind === "stay" ? "Your hotel stay has been cancelled" : "Your lounge reservation has been cancelled",
      heading: kind === "stay" ? "Your stay was cancelled" : "Your reservation was cancelled",
      message: `Your ${titlePrefix} has been cancelled by the hotel team. Contact us if you need to reschedule or submit a new request.`,
      color: "#dc2626",
    },
  };

  const selectedContent = contentByStatus[reservation.status];
  if (!selectedContent) {
    return null;
  }

  return {
    subject: selectedContent.subject,
    text: `Hi ${guestName},\n\n${selectedContent.message}\n\n${summaryText}\n\nIf you need help, contact us via ${supportEmail} or ${supportPhone}.`,
    html: createHotelEmailHtml({
      eyebrow:
        reservation.status === "confirmed"
          ? "Reservation confirmed"
          : reservation.status === "completed"
            ? "Reservation completed"
            : "Reservation cancelled",
      title: selectedContent.heading,
      greeting: `Hi ${guestName},`,
      intro: selectedContent.message,
      rows: summaryRows.filter(Boolean),
      closing: `If you need help, contact us via ${supportEmail} or ${supportPhone}.`,
    }),
  };
}

export async function sendReservationStatusEmail({ kind, reservation }) {
  // Reservations taken by phone or at the desk may have no email address
  if (!reservation.email) return "skipped";

  const transport = createMailTransport();
  if (!transport) {
    return "skipped";
  }

  const store = await Store.findOne({}).select("companyName storeName email storePhone").lean();
  const content = getStatusEmailContent({ kind, reservation, store });
  if (!content) {
    return "skipped";
  }

  try {
    await transport.sendMail({
      from: getMailFromAddress(HOTEL_BRAND_NAME),
      to: reservation.email,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    return "sent";
  } catch (error) {
    console.error("Hotel admin status email failed:", error);
    return "failed";
  }
}
