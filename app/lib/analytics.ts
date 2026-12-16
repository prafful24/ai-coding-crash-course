// Analytics constants live here rather than in analyticsService so that client
// components can import them without pulling the database driver into the
// browser bundle.

/**
 * The platform's cut of every sale. Changing it also recalculates past earnings,
 * because fees are derived from purchases rather than stored.
 */
export const PLATFORM_FEE_RATE = 0.2;

export type ChartPeriod = "day" | "week" | "month";

/** One bar of the earnings chart. */
export type EarningsPeriod = {
  /** The period's first UTC date, as YYYY-MM-DD. */
  start: string;
  /** In cents. */
  earnings: number;
};

/**
 * `days` is the number of UTC dates covered, including today; null means no
 * limit. `period` is what one bar of the earnings chart covers.
 */
export const ANALYTICS_RANGES = {
  "30d": { label: "30 days", days: 30, period: "day" },
  "90d": { label: "90 days", days: 90, period: "week" },
  all: { label: "All time", days: null, period: "month" },
} as const satisfies Record<
  string,
  { label: string; days: number | null; period: ChartPeriod }
>;

export type AnalyticsRange = keyof typeof ANALYTICS_RANGES;

export const DEFAULT_ANALYTICS_RANGE: AnalyticsRange = "30d";

/** Reads a range from a URL parameter. Unknown values get the default. */
export function parseAnalyticsRange(value: string | null): AnalyticsRange {
  return value !== null && Object.hasOwn(ANALYTICS_RANGES, value)
    ? (value as AnalyticsRange)
    : DEFAULT_ANALYTICS_RANGE;
}
