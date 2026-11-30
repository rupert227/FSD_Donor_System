const dateOptions: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
};

const dateFormat = new Intl.DateTimeFormat("en-US", dateOptions);

const dateFormatWithTZ = new Intl.DateTimeFormat("en-US", {
  ...dateOptions,
  timeZoneName: "short",
});

const percentFormat = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const phCurrencyFormat = Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  maximumFractionDigits: 2,
});

export const phCurrencyWholeFormat = Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  maximumFractionDigits: 0,
});

export const reportDateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "long",
});

export const numberFormat = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const numberWholeFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function formatCurrency(
  value: number | null | undefined,
  isWhole = true,
  isReport = true,
): string {
  if (!Number.isFinite(value) || value == null) return "—";

  const stringValue = isWhole
    ? phCurrencyWholeFormat.format(value)
    : phCurrencyFormat.format(value);

  return isReport
    ? value >= 0
      ? stringValue
      : `(${stringValue.replaceAll("-", "")})`
    : stringValue;
}

export function formatNumber(
  value: number | null | undefined,
  isWhole = true,
  isReport = true,
): string {
  if (!Number.isFinite(value) || value == null) return "—";

  const stringValue = isWhole
    ? numberWholeFormat.format(value)
    : numberFormat.format(value);

  return isReport
    ? value >= 0
      ? stringValue
      : `(${stringValue.replaceAll("-", "")})`
    : stringValue;
}

export function formatPercent(
  value: number | null | undefined,
  isReport = true,
): string {
  if (!Number.isFinite(value) || value == null) return "—";

  const stringValue = percentFormat.format(value);

  return isReport
    ? value >= 0
      ? stringValue
      : `(${stringValue.replaceAll("-", "")})`
    : stringValue;
}

export function formatReportDate(
  isoDate: string | null | undefined,
  includeTimezone = true,
): string {
  if (isoDate == null) return "—";

  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";

  const formatter = includeTimezone ? dateFormatWithTZ : dateFormat;
  return formatter.format(date);
}

export function getQuarterFromDate(
  dateValue: string | null | undefined,
): number {
  if (!dateValue) return 0;

  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return 0;

  return Math.floor(parsed.getMonth() / 3);
}

export function toSafeNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/[^0-9.-]+/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function cn(...classes: (string | undefined | null | false)[]) {
  return classes.filter(Boolean).join(" ");
}
