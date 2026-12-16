import { and, eq, exists, gte, ne, or } from "drizzle-orm";
import { db } from "~/db";
import { courses, CourseStatus, enrollments, purchases } from "~/db/schema";
import {
  ANALYTICS_RANGES,
  PLATFORM_FEE_RATE,
  type AnalyticsRange,
  type ChartPeriod,
  type EarningsPeriod,
} from "~/lib/analytics";
import { getUnansweredQuestions } from "./commentService";
import { getCourseRatingSummaries } from "./courseRatingService";
import { getCoursesByInstructor } from "./courseService";
import {
  getEnrollmentProgress,
  type EnrollmentProgress,
} from "./progressService";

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

export type ProgressSummary = {
  /** Mean progress across enrollments, as a whole percentage. */
  average: number;
  finished: number;
  enrolled: number;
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

/**
 * Null when there is nothing to measure. Enrollments in a course without lessons
 * have no progress, so they count towards neither the average nor the finishers.
 */
function summarizeProgress(
  enrolled: EnrollmentProgress[]
): ProgressSummary | null {
  const students = enrolled.filter((student) => student.totalLessons > 0);
  if (students.length === 0) return null;

  const progress = students.reduce(
    (sum, student) => sum + student.completedLessons / student.totalLessons,
    0
  );

  return {
    average: Math.round((progress / students.length) * 100),
    finished: students.filter((student) => student.finished).length,
    enrolled: students.length,
  };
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

  const courseIds = listedCourses.map((course) => course.courseId);
  const ratings = getCourseRatingSummaries(courseIds);
  const students = getEnrollmentProgress(courseIds).filter(
    (student) => student.userId !== instructorId
  );

  return {
    /** False only for someone with no courses at all, listed or not. */
    ownsCourses: getCoursesByInstructor(instructorId).length > 0,
    totals: sumEarnings(sales),
    progress: summarizeProgress(students),
    newEnrollments: students.filter(
      (student) => !rangeStart || student.enrolledAt >= rangeStart.toISOString()
    ).length,
    unansweredQuestions: getUnansweredQuestions(instructorId).length,
    courses: listedCourses.map((course) => ({
      ...course,
      ...sumEarnings(sales.filter((sale) => sale.courseId === course.courseId)),
      progress: summarizeProgress(
        students.filter((student) => student.courseId === course.courseId)
      ),
      rating: ratings.get(course.courseId)!,
    })),
    chart: getEarningsChart(sales, range, now),
  };
}
