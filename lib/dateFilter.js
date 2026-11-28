/**
 * Shared date filter utility for consistent time range filtering across all pages
 */

export const REPORT_TIME_ZONE = "Africa/Lagos";

const dateFormatterCache = new Map();
const dateTimeFormatterCache = new Map();

function getDateFormatter(timeZone = REPORT_TIME_ZONE) {
  if (!dateFormatterCache.has(timeZone)) {
    dateFormatterCache.set(
      timeZone,
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      })
    );
  }

  return dateFormatterCache.get(timeZone);
}

function getDateTimeFormatter(timeZone = REPORT_TIME_ZONE) {
  if (!dateTimeFormatterCache.has(timeZone)) {
    dateTimeFormatterCache.set(
      timeZone,
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
    );
  }

  return dateTimeFormatterCache.get(timeZone);
}

function getFormatterPart(parts, type) {
  return parts.find((part) => part.type === type)?.value || null;
}

function toValidDate(value) {
  if (value === null || value === undefined || value === "") return null;

  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDateKeyFromDate(date) {
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function toLocalDateFromKey(value) {
  const parsed = parseDateKey(value);
  if (!parsed) return null;

  return new Date(parsed.year, parsed.month - 1, parsed.day);
}

export function parseDateKey(value) {
  if (!value) return null;

  const [year, month, day] = String(value).split("-").map(Number);
  if (!year || !month || !day) return null;

  return {
    year,
    month,
    day,
    key: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

export function getDateKey(value, timeZone = REPORT_TIME_ZONE) {
  const date = toValidDate(value);
  if (!date) return null;

  const parts = getDateFormatter(timeZone).formatToParts(date);
  const year = getFormatterPart(parts, "year");
  const month = getFormatterPart(parts, "month");
  const day = getFormatterPart(parts, "day");

  if (!year || !month || !day) return null;
  return `${year}-${month}-${day}`;
}

export function getDateTimeParts(value, timeZone = REPORT_TIME_ZONE) {
  const date = toValidDate(value);
  if (!date) return null;

  const parts = getDateTimeFormatter(timeZone).formatToParts(date);
  const year = getFormatterPart(parts, "year");
  const month = getFormatterPart(parts, "month");
  const day = getFormatterPart(parts, "day");
  const hour = getFormatterPart(parts, "hour");
  const minute = getFormatterPart(parts, "minute");

  if (!year || !month || !day || !hour || !minute) return null;

  return {
    year,
    month,
    day,
    hour,
    minute,
    dateKey: `${year}-${month}-${day}`,
  };
}

export function getTodayDateKey(timeZone = REPORT_TIME_ZONE) {
  return getDateKey(new Date(), timeZone);
}

export function addDaysToDateKey(value, days) {
  const date = toLocalDateFromKey(value);
  if (!date) return null;

  date.setDate(date.getDate() + days);
  return formatDateKeyFromDate(date);
}

export function getWeekStartDateKey(value, timeZone = REPORT_TIME_ZONE) {
  const dateKey = parseDateKey(value)?.key || getDateKey(value, timeZone);
  const date = toLocalDateFromKey(dateKey);
  if (!date) return null;

  const day = date.getDay();
  date.setDate(date.getDate() - (day === 0 ? 6 : day - 1));
  return formatDateKeyFromDate(date);
}

export function isInTimeRange(txDate, timeRange, timeZone = REPORT_TIME_ZONE) {
  const todayKey = getTodayDateKey(timeZone);
  const txKey = getDateKey(txDate, timeZone);
  const today = toLocalDateFromKey(todayKey);
  const tx = toLocalDateFromKey(txKey);
  const todayParts = parseDateKey(todayKey);

  if (!today || !tx || !todayParts || !txKey) return false;

  const diff = Math.floor((today - tx) / 86400000);

  switch (timeRange) {
    case "today":
      return diff === 0;
    case "yesterday":
      return diff === 1;
    case "thisWeek": {
      const weekStart = getWeekStartDateKey(todayKey, timeZone);
      return Boolean(weekStart && txKey >= weekStart);
    }
    case "thisMonth":
      return txKey >= `${String(todayParts.year).padStart(4, "0")}-${String(todayParts.month).padStart(2, "0")}-01`;
    case "lastWeek": {
      const thisWeekStart = getWeekStartDateKey(todayKey, timeZone);
      const lastWeekStart = addDaysToDateKey(thisWeekStart, -7);
      const lastWeekEnd = addDaysToDateKey(thisWeekStart, -1);
      return Boolean(lastWeekStart && lastWeekEnd && txKey >= lastWeekStart && txKey <= lastWeekEnd);
    }
    case "lastMonth": {
      const currentMonthStart = toLocalDateFromKey(
        `${String(todayParts.year).padStart(4, "0")}-${String(todayParts.month).padStart(2, "0")}-01`
      );
      if (!currentMonthStart) return false;

      const lastMonthEnd = new Date(currentMonthStart);
      lastMonthEnd.setDate(0);
      const lastMonthStart = new Date(lastMonthEnd.getFullYear(), lastMonthEnd.getMonth(), 1);

      return txKey >= formatDateKeyFromDate(lastMonthStart) && txKey <= formatDateKeyFromDate(lastMonthEnd);
    }
    case "thisYear":
      return txKey >= `${String(todayParts.year).padStart(4, "0")}-01-01`;
    case "lastYear":
      return (
        txKey >= `${String(todayParts.year - 1).padStart(4, "0")}-01-01` &&
        txKey <= `${String(todayParts.year - 1).padStart(4, "0")}-12-31`
      );
    default: {
      const daysMap = {
        last7: 7,
        last14: 14,
        last30: 30,
        last60: 60,
        last90: 90,
        last365: 365,
      };
      return diff <= (daysMap[timeRange] || 30);
    }
  }
}

/**
 * Check if a date falls within a custom date range
 */
export function isInDateRange(txDate, startDate, endDate, timeZone = REPORT_TIME_ZONE) {
  const txKey = getDateKey(txDate, timeZone);
  const startKey = parseDateKey(startDate)?.key;
  const endKey = parseDateKey(endDate)?.key;

  return Boolean(txKey && startKey && endKey && txKey >= startKey && txKey <= endKey);
}


const RANGE_DAYS = { last7: 7, last14: 14, last30: 30, last60: 60, last90: 90, last365: 365 };

/** First day (Lagos date key) of a named period such as "thisMonth" or "last30". */
export function getTimeRangeStartKey(timeRange, timeZone = REPORT_TIME_ZONE) {
  const todayKey = getTodayDateKey(timeZone);
  const today = parseDateKey(todayKey);
  if (!today) return null;
  const year = String(today.year).padStart(4, "0");
  const month = String(today.month).padStart(2, "0");

  switch (timeRange) {
    case "today":
      return todayKey;
    case "yesterday":
      return addDaysToDateKey(todayKey, -1);
    case "week":
    case "thisWeek":
      return getWeekStartDateKey(todayKey, timeZone);
    case "lastWeek":
      return addDaysToDateKey(getWeekStartDateKey(todayKey, timeZone), -7);
    case "month":
    case "thisMonth":
      return `${year}-${month}-01`;
    case "lastMonth": {
      const lastMonth = new Date(today.year, today.month - 2, 1);
      return `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, "0")}-01`;
    }
    case "thisYear":
      return `${year}-01-01`;
    case "lastYear":
      return `${String(today.year - 1).padStart(4, "0")}-01-01`;
    case "all":
      return null;
    default:
      return addDaysToDateKey(todayKey, -(RANGE_DAYS[timeRange] || 30));
  }
}

/**
 * Dates to request from the server for a period: from the period's first day
 * (or a custom start) to today. With includePrevious, the window also covers an
 * equal stretch before it, for "vs previous period" comparisons. Pages keep
 * their own exact filtering; this only stops them downloading every sale ever.
 */
export function getTransactionFetchWindow(timeRange, { startDate, endDate, includePrevious = false } = {}, timeZone = REPORT_TIME_ZONE) {
  const todayKey = getTodayDateKey(timeZone);
  const isCustom = timeRange === "custom";
  const startKey = isCustom ? parseDateKey(startDate)?.key || null : getTimeRangeStartKey(timeRange, timeZone);
  const endKey = isCustom ? parseDateKey(endDate)?.key || todayKey : todayKey;
  if (!startKey) return {};

  if (!includePrevious) return { from: startKey, to: endKey };

  const start = toLocalDateFromKey(startKey);
  const end = toLocalDateFromKey(endKey);
  const lengthDays = start && end ? Math.max(1, Math.round((end - start) / 86400000) + 1) : 31;
  return { from: addDaysToDateKey(startKey, -(lengthDays + 7)), to: endKey };
}

/** Query string for /api/transactions/transactions from a fetch window. */
export function toTransactionRangeQuery(window = {}) {
  const params = new URLSearchParams();
  if (window.from) params.set("from", window.from);
  if (window.to) params.set("to", window.to);
  const query = params.toString();
  return query ? `?${query}` : "";
}
