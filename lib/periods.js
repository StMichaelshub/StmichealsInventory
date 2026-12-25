/**
 * The periods the dashboard and the AI assistant offer, as Lagos days. Weeks start on Sunday, as
 * the dashboard counts them.
 */
import { getTodayDateKey } from "@/lib/dateFilter";

export const shiftDay = (key, days) => new Date(Date.parse(`${key}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);

export const PERIOD_LABELS = {
  today: "Today",
  yesterday: "Yesterday",
  week: "This week",
  lastWeek: "Last week",
  month: "This month",
  lastMonth: "Last month",
  last30: "Last 30 days",
};

/** { from, to } for a period, or null for a custom period without both dates. */
export function getPeriodDays(period, custom = {}, today = getTodayDateKey()) {
  const weekStart = shiftDay(today, -new Date(`${today}T12:00:00Z`).getUTCDay());
  const monthStart = `${today.slice(0, 8)}01`;
  const lastMonthEnd = shiftDay(monthStart, -1);
  switch (period) {
    case "yesterday":
      return { from: shiftDay(today, -1), to: shiftDay(today, -1) };
    case "week":
      return { from: weekStart, to: today };
    case "lastWeek":
      return { from: shiftDay(weekStart, -7), to: shiftDay(weekStart, -1) };
    case "month":
      return { from: monthStart, to: today };
    case "lastMonth":
      return { from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd };
    case "last30":
      return { from: shiftDay(today, -29), to: today };
    case "custom":
      return custom.startDate && custom.endDate ? { from: custom.startDate, to: custom.endDate } : null;
    default:
      return { from: today, to: today };
  }
}

/** The same number of days just before a period, for "compared with". */
export function previousDays({ from, to }) {
  const length = daysBetween(from, to) + 1;
  return { from: shiftDay(from, -length), to: shiftDay(from, -1) };
}
