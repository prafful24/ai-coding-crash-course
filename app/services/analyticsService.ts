import { and, eq, exists, gte, ne, or } from "drizzle-orm";
import { db } from "~/db";
import { courses, CourseStatus, enrollments, purchases } from "~/db/schema";
import {
  ANALYTICS_RANGES,
  PLATFORM_FEE_RATE,
  type AnalyticsRange,
  type ChartPeriod,
} from "~/lib/analytics";
import { getCoursesByInstructor } from "./courseService";

// ─── Analytics Service ───
// Every calculation behind the instructor analytics pages.
// All amounts are in cents, and all dates are UTC.
// Uses positional parameters (project convention).

export type Earnings = {
  /** What buyers paid. */
  gross: number;
  /** The platform's cut. */
  fee: number;
  /** What the instructor keeps: gross minus fee. */
  earnings: number;
};

export type EarningsPeriod = {
  /** The period's first date, as YYYY-MM-DD. */
  start: string;
  earnings: number;
};

type Sale = { courseId: number; amountPaid: number; createdAt: string };

// Instructors testing their own course must not change its numbers. Both need
// the course in scope, through a join or an outer query.
const notOwnPurchase = ne(purchases.userId, courses.instructorId);
const notOwnEnrollment = ne(enrollments.userId, courses.instructorId);

/**
 * The fee is rounded per sale, so any way of splitting the same sales adds up to
 * the same totals.
 */
function sumEarnings(sales: Sale[]): Earnings {
  let gross = 0;
  let fee = 0;

  for (const sale of sales) {
    gross += sale.amountPaid;
    fee += Math.round(sale.amountPaid * PLATFORM_FEE_RATE);
  }

  return { gross, fee, earnings: gross - fee };
}

/** Midnight UTC on the range's first day, or null when it has no start. */
function getRangeStart(range: AnalyticsRange, now: Date): Date | null {
  const { days } = ANALYTICS_RANGES[range];
  if (days === null) return null;

  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - (days - 1)
    )
  );
}

/**
 * Midnight UTC on the first day of the period containing `date`, or of the one
 * `offset` periods later.
 */
function startOfPeriod(date: Date, period: ChartPeriod, offset = 0): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();

  switch (period) {
    case "day":
      return new Date(Date.UTC(year, month, day + offset));
    case "week": {
      const daysSinceMonday = (date.getUTCDay() + 6) % 7;
      return new Date(
        Date.UTC(year, month, day - daysSinceMonday + offset * 7)
      );
    }
    case "month":
      return new Date(Date.UTC(year, month + offset, 1));
  }
}

/**
 * Earnings for every period from the start of the range (or the first sale, when
 * the range has no start) up to now, including periods without sales.
 */
function getEarningsChart(
  sales: Sale[],
  range: AnalyticsRange,
  now: Date
): EarningsPeriod[] {
  const { period } = ANALYTICS_RANGES[range];
  const toKey = (date: Date) => date.toISOString().slice(0, 10);

  const salesByPeriod = new Map<string, Sale[]>();
  for (const sale of sales) {
    const key = toKey(startOfPeriod(new Date(sale.createdAt), period));
    const group = salesByPeriod.get(key);
    if (group) group.push(sale);
    else salesByPeriod.set(key, [sale]);
  }

  // Sales arrive oldest first.
  const first =
    getRangeStart(range, now) ??
    (sales.length > 0 ? new Date(sales[0].createdAt) : now);

  const chart: EarningsPeriod[] = [];
  for (
    let start = startOfPeriod(first, period);
    start <= now;
    start = startOfPeriod(start, period, 1)
  ) {
    const key = toKey(start);
    chart.push({
      start: key,
      earnings: sumEarnings(salesByPeriod.get(key) ?? []).earnings,
    });
  }

  return chart;
}

/**
 * Everything on the analytics overview for one instructor. `now` is passed in so
 * that date ranges can be tested.
 */
export function getAnalyticsOverview(
  instructorId: number,
  range: AnalyticsRange,
  now: Date
) {
  const rangeStart = getRangeStart(range, now);

  // Published courses always appear. Drafts and archived courses appear once
  // they have any activity, whatever the range, so past earnings don't vanish.
  const listedCourses = db
    .select({
      courseId: courses.id,
      title: courses.title,
      status: courses.status,
    })
    .from(courses)
    .where(
      and(
        eq(courses.instructorId, instructorId),
        or(
          eq(courses.status, CourseStatus.Published),
          exists(
            db
              .select({ id: purchases.id })
              .from(purchases)
              .where(and(eq(purchases.courseId, courses.id), notOwnPurchase))
          ),
          exists(
            db
              .select({ id: enrollments.id })
              .from(enrollments)
              .where(
                and(eq(enrollments.courseId, courses.id), notOwnEnrollment)
              )
          )
        )
      )
    )
    .orderBy(courses.id)
    .all();

  const sales = db
    .select({
      courseId: purchases.courseId,
      amountPaid: purchases.amountPaid,
      createdAt: purchases.createdAt,
    })
    .from(purchases)
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(
      and(
        eq(courses.instructorId, instructorId),
        notOwnPurchase,
        // Timestamps are ISO strings in UTC, so they sort chronologically.
        rangeStart
          ? gte(purchases.createdAt, rangeStart.toISOString())
          : undefined
      )
    )
    .orderBy(purchases.createdAt)
    .all();

  return {
    /** False only for someone with no courses at all, listed or not. */
    ownsCourses: getCoursesByInstructor(instructorId).length > 0,
    totals: sumEarnings(sales),
    courses: listedCourses.map((course) => ({
      ...course,
      ...sumEarnings(sales.filter((sale) => sale.courseId === course.courseId)),
    })),
    chart: getEarningsChart(sales, range, now),
  };
}
