/**
 * Locale-aware formatting for API responses and receipts.
 *
 * The UI language is the user's own preference; the timezone is the store's,
 * because a receipt must show the time the customer was actually there. Call
 * these instead of hand-building strings so Japanese zero-decimal currency and
 * Nepali grouping follow the platform's own rules.
 */
export interface FormatOptions {
  locale?: string | null;
  timezone?: string | null;
  currency?: string | null;
}

export function resolveLocale(
  locale?: string | null,
  fallback = 'en',
): string {
  const value = locale?.trim();
  return value || fallback;
}

/**
 * Decimal places a currency actually uses: 0 for JPY, 2 for USD, 3 for KWD.
 * Split bills round on this grid so a Japanese check never asks for 0.33 yen.
 */
export function currencyMinorUnits(currency?: string | null): number {
  const code = currency?.trim().toUpperCase();
  if (!code) return 2;
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: code,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** Format money in the selected locale, e.g. `$1,234.50` or `￥1,200`. */
export function formatMoney(
  value: number | string | { toString(): string },
  options: FormatOptions = {},
): string {
  const amount = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(amount)) return '';
  const currency = options.currency?.trim() || 'USD';
  try {
    return new Intl.NumberFormat(resolveLocale(options.locale), {
      style: 'currency',
      currency,
    }).format(amount);
  } catch {
    // Unknown currency code: still show a usable amount rather than throwing
    // from a receipt render.
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** Format a quantity/count with locale grouping, e.g. `1,234.5`. */
export function formatNumber(
  value: number | string | { toString(): string },
  options: FormatOptions & { maximumFractionDigits?: number } = {},
): string {
  const amount = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(amount)) return '';
  try {
    return new Intl.NumberFormat(resolveLocale(options.locale), {
      maximumFractionDigits: options.maximumFractionDigits ?? 3,
    }).format(amount);
  } catch {
    return String(amount);
  }
}

/** Format a date/time in the store's timezone using the chosen locale. */
export function formatDate(
  value: Date | string | number,
  options: FormatOptions = {},
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(resolveLocale(options.locale), {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(options.timezone ? { timeZone: options.timezone } : {}),
    }).format(date);
  } catch {
    return date.toISOString();
  }
}
