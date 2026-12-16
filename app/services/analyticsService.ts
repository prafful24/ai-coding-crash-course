import { and, eq, exists, gte, ne, or, type SQL } from "drizzle-orm";
import { db } from "~/db";
import {
  courses,
  CourseStatus,
  enrollments,
  lessonProgress,
  LessonProgressStatus,
  lessons,
  modules,
  purchases,
  users,
} from "~/db/schema";
import {
  ANALYTICS_RANGES,
  PLATFORM_FEE_RATE,
  type AnalyticsRange,
  type ChartPeriod,
  type EarningsPeriod,
} from "~/lib/analytics";
import { getUnansweredQuestions } from "./commentService";
import { getCourseRatingSummaries } from "./courseRatingService";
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

export type HeadlineNumbers = {
  totals: Earnings;
  progress: ProgressSummary | null;
  newEnrollments: number;
  unansweredQuestions: number;
};

export type LessonDropOff = {
  lessonId: number;
  title: string;
  /** Enrolled students who completed this lesson or any later one. */
  reached: number;
  /** `reached` as a whole percentage of enrolled students. */
  percentage: number;
  /**
   * How many fewer students reached this lesson than the one before it. The
   * first lesson is compared with everyone enrolled.
   */
  fall: number;
  /** One of the course's largest falls. */
  highlighted: boolean;
};

export type ModuleDropOff = {
  moduleId: number;
  title: string;
  lessons: LessonDropOff[];
};

export type CourseDropOff = {
  /** Every percentage and the first fall are measured against this. */
  enrolled: number;
  /** In course order, without modules that have no lessons. */
  modules: ModuleDropOff[];
};

const HIGHLIGHTED_FALLS = 3;

type Course = typeof courses.$inferSelect;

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

/** Sales since the start of the range, oldest first. */
function getSales(scope: SQL | undefined, rangeStart: Date | null): Sale[] {
  return db
    .select({
      courseId: purchases.courseId,
      amountPaid: purchases.amountPaid,
      createdAt: purchases.createdAt,
    })
    .from(purchases)
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(
      and(
        scope,
        notOwnPurchase,
        // Timestamps are ISO strings in UTC, so they sort chronologically.
        rangeStart
          ? gte(purchases.createdAt, rangeStart.toISOString())
          : undefined
      )
    )
    .orderBy(purchases.createdAt)
    .all();
}

/** Everyone enrolled in the given courses, except each course's instructor. */
function getStudents(
  scope: { courseId: number; instructorId: number }[]
): EnrollmentProgress[] {
  const instructorByCourse = new Map(
    scope.map(({ courseId, instructorId }) => [courseId, instructorId])
  );

  return getEnrollmentProgress([...instructorByCourse.keys()]).filter(
    (student) => student.userId !== instructorByCourse.get(student.courseId)
  );
}

/** The numbers at the top of both analytics pages. */
function getHeadlineNumbers(
  sales: Sale[],
  students: EnrollmentProgress[],
  unansweredQuestions: number,
  rangeStart: Date | null
): HeadlineNumbers {
  return {
    totals: sumEarnings(sales),
    progress: summarizeProgress(students),
    newEnrollments: students.filter(
      (student) => !rangeStart || student.enrolledAt >= rangeStart.toISOString()
    ).length,
    unansweredQuestions,
  };
}

/**
 * Everyone an admin can narrow the overview to: whoever owns a course, even if
 * they are no longer an instructor.
 */
export function getAnalyticsInstructors() {
  return db
    .selectDistinct({ id: users.id, name: users.name })
    .from(users)
    .innerJoin(courses, eq(courses.instructorId, users.id))
    .orderBy(users.name, users.id)
    .all();
}

/**
 * Everything on the analytics overview for one instructor, or for all of them
 * combined when `instructorId` is null. `now` is passed in so that date ranges
 * can be tested.
 */
export function getAnalyticsOverview(
  instructorId: number | null,
  range: AnalyticsRange,
  now: Date
) {
  const rangeStart = getRangeStart(range, now);
  const inScope =
    instructorId === null ? undefined : eq(courses.instructorId, instructorId);

  // Published courses always appear. Drafts and archived courses appear once
  // they have any activity, whatever the range, so past earnings don't vanish.
  const listedCourses = db
    .select({
      courseId: courses.id,
      title: courses.title,
      status: courses.status,
      instructorId: courses.instructorId,
    })
    .from(courses)
    .where(
      and(
        inScope,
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

  const anyCourse = db
    .select({ id: courses.id })
    .from(courses)
    .where(inScope)
    .limit(1)
    .get();

  const sales = getSales(inScope, rangeStart);

  const ratings = getCourseRatingSummaries(
    listedCourses.map((course) => course.courseId)
  );
  const students = getStudents(listedCourses);

  return {
    /** False only when there are no courses at all, listed or not. */
    hasCourses: anyCourse !== undefined,
    ...getHeadlineNumbers(
      sales,
      students,
      getUnansweredQuestions(instructorId).length,
      rangeStart
    ),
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

/**
 * Where a course's students stop, lesson by lesson. Null when there is nothing to
 * measure, because the course has no students or no lessons.
 */
function getDropOff(
  courseId: number,
  students: EnrollmentProgress[]
): CourseDropOff | null {
  const courseLessons = db
    .select({
      lessonId: lessons.id,
      title: lessons.title,
      moduleId: modules.id,
      moduleTitle: modules.title,
    })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    // Positions are not unique, so ids settle any ties.
    .orderBy(modules.position, modules.id, lessons.position, lessons.id)
    .all();

  if (students.length === 0 || courseLessons.length === 0) return null;

  const completions = db
    .select({
      userId: lessonProgress.userId,
      lessonId: lessonProgress.lessonId,
    })
    .from(lessonProgress)
    .innerJoin(lessons, eq(lessonProgress.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(
      and(
        eq(modules.courseId, courseId),
        eq(lessonProgress.status, LessonProgressStatus.Completed)
      )
    )
    .all();

  // How far into the course each person got. Completing a lesson counts as
  // reaching every lesson before it, so only the last one matters.
  const order = new Map(courseLessons.map(({ lessonId }, i) => [lessonId, i]));
  const furthest = new Map<number, number>();
  for (const { userId, lessonId } of completions) {
    const index = order.get(lessonId)!;
    furthest.set(userId, Math.max(index, furthest.get(userId) ?? index));
  }

  const reached = courseLessons.map(
    (_, i) =>
      students.filter((student) => (furthest.get(student.userId) ?? -1) >= i)
        .length
  );
  const falls = reached.map(
    (count, i) => (i === 0 ? students.length : reached[i - 1]) - count
  );
  // Sorting is stable, so ties stay in course order.
  const highlighted = new Set(
    falls
      .map((fall, i) => ({ fall, i }))
      .filter(({ fall }) => fall > 0)
      .sort((a, b) => b.fall - a.fall)
      .slice(0, HIGHLIGHTED_FALLS)
      .map(({ i }) => i)
  );

  const moduleDropOffs: ModuleDropOff[] = [];
  courseLessons.forEach(({ lessonId, title, moduleId, moduleTitle }, i) => {
    if (moduleDropOffs.at(-1)?.moduleId !== moduleId) {
      moduleDropOffs.push({ moduleId, title: moduleTitle, lessons: [] });
    }
    moduleDropOffs.at(-1)!.lessons.push({
      lessonId,
      title,
      reached: reached[i],
      percentage: Math.round((reached[i] / students.length) * 100),
      fall: falls[i],
      highlighted: highlighted.has(i),
    });
  });

  return { enrolled: students.length, modules: moduleDropOffs };
}

/** Everything on one course's analytics page. */
export function getCourseAnalytics(
  course: Course,
  range: AnalyticsRange,
  now: Date
) {
  const rangeStart = getRangeStart(range, now);
  const students = getStudents([
    { courseId: course.id, instructorId: course.instructorId },
  ]);
  const questions = getUnansweredQuestions(course.instructorId).filter(
    (question) => question.courseSlug === course.slug
  );

  return {
    ...getHeadlineNumbers(
      getSales(eq(courses.id, course.id), rangeStart),
      students,
      questions.length,
      rangeStart
    ),
    dropOff: getDropOff(course.id, students),
  };
}
