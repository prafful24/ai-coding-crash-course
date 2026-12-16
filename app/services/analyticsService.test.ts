import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import type { AnalyticsRange } from "~/lib/analytics";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

// Import after mock so the module picks up our test db
import {
  getAnalyticsInstructors,
  getAnalyticsOverview,
  getCourseAnalytics,
} from "./analyticsService";
import { createComment } from "./commentService";
import { redeemCoupon } from "./couponService";
import { rateCourse } from "./courseRatingService";
import { createTeamPurchase } from "./purchaseService";

// A Wednesday.
const NOW = new Date("2026-07-15T12:00:00.000Z");

function createUser(name: string, email: string, role: schema.UserRole) {
  return testDb
    .insert(schema.users)
    .values({ name, email, role })
    .returning()
    .get();
}

function sell(
  amountPaid: number,
  createdAt = "2026-07-15T09:00:00.000Z",
  courseId = base.course.id,
  userId = base.user.id
) {
  return testDb
    .insert(schema.purchases)
    .values({ userId, courseId, amountPaid, country: "US", createdAt })
    .returning()
    .get();
}

function enroll(
  courseId: number,
  userId = base.user.id,
  enrolledAt = "2026-07-15T09:00:00.000Z"
) {
  return testDb
    .insert(schema.enrollments)
    .values({ userId, courseId, enrolledAt })
    .returning()
    .get();
}

/** Adds a module of lessons to a course, after any it already has. */
function addLessons(courseId: number, count: number) {
  const position = testDb.select().from(schema.modules).all().length + 1;
  const module = testDb
    .insert(schema.modules)
    .values({ courseId, title: `Module ${position}`, position })
    .returning()
    .get();

  return Array.from({ length: count }, (_, i) =>
    testDb
      .insert(schema.lessons)
      .values({
        moduleId: module.id,
        title: `Lesson ${i + 1}`,
        position: i + 1,
      })
      .returning()
      .get()
  );
}

function complete(
  lessons: { id: number }[],
  userId = base.user.id,
  status = schema.LessonProgressStatus.Completed
) {
  for (const lesson of lessons) {
    testDb
      .insert(schema.lessonProgress)
      .values({ userId, lessonId: lesson.id, status })
      .run();
  }
}

function createStudent(name: string) {
  return createUser(
    name,
    `${name.toLowerCase()}@example.com`,
    schema.UserRole.Student
  );
}

function createCourse(
  title: string,
  {
    status = schema.CourseStatus.Published,
    instructorId = base.instructor.id,
  }: { status?: schema.CourseStatus; instructorId?: number } = {}
) {
  return testDb
    .insert(schema.courses)
    .values({
      title,
      slug: title.toLowerCase().replaceAll(" ", "-"),
      description: "Another course",
      salesCopy: "Sales copy for another course.",
      instructorId,
      categoryId: base.category.id,
      status,
    })
    .returning()
    .get();
}

describe("analyticsService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("earnings", () => {
    it("splits a sale into gross, a 20% platform fee and earnings", () => {
      sell(10000);

      const { totals } = getAnalyticsOverview(base.instructor.id, "30d", NOW);

      expect(totals).toEqual({ gross: 10000, fee: 2000, earnings: 8000 });
    });

    it("rounds the fee to the nearest cent for each purchase, not on the total", () => {
      // 20% of 4999 is 999.8, so each fee is 1000. Rounding the total instead
      // would give 2999.
      sell(4999);
      sell(4999);
      sell(4999);

      const { totals } = getAnalyticsOverview(base.instructor.id, "30d", NOW);

      expect(totals).toEqual({ gross: 14997, fee: 3000, earnings: 11997 });
    });

    it("breaks earnings down by course, adding up exactly to the totals", () => {
      const second = createCourse("Second Course");
      sell(4999);
      sell(2501, undefined, second.id);
      sell(2501, undefined, second.id);

      const { totals, courses } = getAnalyticsOverview(
        base.instructor.id,
        "30d",
        NOW
      );

      // 20% of 2501 is 500.2, so each fee is 500.
      expect(courses).toMatchObject([
        { title: "Test Course", gross: 4999, fee: 1000, earnings: 3999 },
        { title: "Second Course", gross: 5002, fee: 1000, earnings: 4002 },
      ]);
      expect(totals).toEqual({ gross: 10001, fee: 2000, earnings: 8001 });
    });

    it("excludes the instructor's own purchases", () => {
      sell(10000);
      sell(5000, undefined, base.course.id, base.instructor.id);

      const { totals, courses } = getAnalyticsOverview(
        base.instructor.id,
        "30d",
        NOW
      );

      expect(totals.gross).toBe(10000);
      expect(courses).toMatchObject([{ gross: 10000 }]);
    });

    it("counts a team purchase once, in full, on its purchase date", () => {
      const { coupons } = createTeamPurchase(
        base.user.id,
        base.course.id,
        25000,
        "US",
        5
      );
      testDb
        .update(schema.purchases)
        .set({ createdAt: "2026-07-10T09:00:00.000Z" })
        .run();
      // A seat redeemed later is an enrollment, not another sale.
      const member = createUser(
        "Team Member",
        "member@example.com",
        schema.UserRole.Student
      );
      redeemCoupon(coupons[0].code, member.id, "US");

      const { totals, chart } = getAnalyticsOverview(
        base.instructor.id,
        "30d",
        NOW
      );

      expect(totals).toEqual({ gross: 25000, fee: 5000, earnings: 20000 });
      expect(chart.filter((period) => period.earnings > 0)).toEqual([
        { start: "2026-07-10", earnings: 20000 },
      ]);
    });

    it("shows a free course with students at zero", () => {
      enroll(base.course.id);
      sell(0);

      const { totals, courses } = getAnalyticsOverview(
        base.instructor.id,
        "30d",
        NOW
      );

      expect(totals).toEqual({ gross: 0, fee: 0, earnings: 0 });
      expect(courses).toMatchObject([{ gross: 0, fee: 0, earnings: 0 }]);
    });
  });

  describe("which courses appear", () => {
    function listedTitles(range: AnalyticsRange = "30d") {
      return getAnalyticsOverview(base.instructor.id, range, NOW).courses.map(
        (course) => course.title
      );
    }

    it("lists a published course without sales at zero", () => {
      const { courses } = getAnalyticsOverview(base.instructor.id, "30d", NOW);

      expect(courses).toMatchObject([
        { title: "Test Course", gross: 0, fee: 0, earnings: 0 },
      ]);
    });

    it("hides draft and archived courses without sales or enrollments", () => {
      createCourse("Draft", { status: schema.CourseStatus.Draft });
      createCourse("Archived", { status: schema.CourseStatus.Archived });

      expect(listedTitles()).toEqual(["Test Course"]);
    });

    it("lists a draft or archived course that has sales, even outside the range", () => {
      const draft = createCourse("Draft", {
        status: schema.CourseStatus.Draft,
      });
      const archived = createCourse("Archived", {
        status: schema.CourseStatus.Archived,
      });
      sell(1000, "2026-07-15T09:00:00.000Z", draft.id);
      sell(1000, "2024-01-01T09:00:00.000Z", archived.id);

      expect(listedTitles("30d")).toEqual(["Test Course", "Draft", "Archived"]);
    });

    it("lists a draft or archived course that has enrollments but no sales", () => {
      const draft = createCourse("Draft", {
        status: schema.CourseStatus.Draft,
      });
      const archived = createCourse("Archived", {
        status: schema.CourseStatus.Archived,
      });
      enroll(draft.id);
      enroll(archived.id);

      expect(listedTitles()).toEqual(["Test Course", "Draft", "Archived"]);
    });

    it("ignores the instructor's own purchases and enrollments", () => {
      const bought = createCourse("Bought", {
        status: schema.CourseStatus.Draft,
      });
      const enrolled = createCourse("Enrolled", {
        status: schema.CourseStatus.Archived,
      });
      sell(1000, undefined, bought.id, base.instructor.id);
      enroll(enrolled.id, base.instructor.id);

      expect(listedTitles()).toEqual(["Test Course"]);
    });

    it("leaves out other instructors' courses and sales", () => {
      const other = createUser(
        "Other Instructor",
        "other@example.com",
        schema.UserRole.Instructor
      );
      const otherCourse = createCourse("Other", { instructorId: other.id });
      sell(1000, undefined, otherCourse.id);

      const overview = getAnalyticsOverview(base.instructor.id, "30d", NOW);

      expect(listedTitles()).toEqual(["Test Course"]);
      expect(overview.totals.gross).toBe(0);
    });
  });

  describe("time range", () => {
    function gross(range: AnalyticsRange) {
      return getAnalyticsOverview(base.instructor.id, range, NOW).totals.gross;
    }

    // Each sale is a distinct amount, so a total says which ones were counted.
    it("counts 30 UTC dates including today", () => {
      sell(1, "2026-06-15T23:59:59.999Z"); // just before
      sell(10, "2026-06-16T00:00:00.000Z"); // first moment
      sell(100, "2026-07-15T23:59:59.999Z"); // last moment of today

      expect(gross("30d")).toBe(110);
    });

    it("counts 90 UTC dates including today", () => {
      sell(1, "2026-04-16T23:59:59.999Z");
      sell(10, "2026-04-17T00:00:00.000Z");
      sell(100, "2026-07-15T23:59:59.999Z");

      expect(gross("90d")).toBe(110);
    });

    it("uses UTC dates when the server's own date differs", () => {
      vi.stubEnv("TZ", "America/Los_Angeles");
      const now = new Date("2026-07-15T02:00:00.000Z");
      expect(now.getDate()).toBe(14); // still yesterday on the server

      sell(1000, "2026-06-15T23:59:59.999Z");
      sell(2000, "2026-06-16T00:00:00.000Z");
      sell(3000, "2026-07-15T01:00:00.000Z");

      const { totals, chart } = getAnalyticsOverview(
        base.instructor.id,
        "30d",
        now
      );

      expect(totals.gross).toBe(5000);
      expect(chart).toHaveLength(30);
      expect(chart[0]).toEqual({ start: "2026-06-16", earnings: 1600 });
      expect(chart[29]).toEqual({ start: "2026-07-15", earnings: 2400 });
    });

    it("counts every sale for all time", () => {
      sell(1, "2020-01-01T00:00:00.000Z");
      sell(10, "2026-04-17T00:00:00.000Z");
      sell(100, "2026-07-15T23:59:59.999Z");

      expect(gross("all")).toBe(111);
    });
  });

  describe("chart", () => {
    function chart(range: AnalyticsRange) {
      return getAnalyticsOverview(base.instructor.id, range, NOW).chart;
    }

    it("groups 30 days by UTC day, keeping days without sales", () => {
      sell(1000, "2026-06-16T00:00:00.000Z");
      sell(1000, "2026-07-15T00:00:00.000Z");
      sell(2000, "2026-07-15T23:59:59.999Z");

      const days = chart("30d");

      expect(days).toHaveLength(30);
      expect(days[0]).toEqual({ start: "2026-06-16", earnings: 800 });
      expect(days[1]).toEqual({ start: "2026-06-17", earnings: 0 });
      expect(days[29]).toEqual({ start: "2026-07-15", earnings: 2400 });
    });

    it("groups 90 days by week starting Monday", () => {
      sell(1000, "2026-07-05T23:59:59.999Z"); // Sunday
      sell(2000, "2026-07-06T00:00:00.000Z"); // Monday
      sell(3000, "2026-07-12T23:59:59.999Z"); // the following Sunday

      const weeks = chart("90d");

      // The range opens on Friday 17 April, part-way through its first week.
      expect(weeks).toHaveLength(14);
      expect(weeks[0]).toEqual({ start: "2026-04-13", earnings: 0 });
      expect(weeks.slice(-3)).toEqual([
        { start: "2026-06-29", earnings: 800 },
        { start: "2026-07-06", earnings: 4000 },
        { start: "2026-07-13", earnings: 0 },
      ]);
    });

    it("groups all time by month, from the first sale to now", () => {
      // Recorded out of order.
      sell(2000, "2026-02-01T00:00:00.000Z");
      sell(1000, "2025-11-30T23:59:59.999Z");

      expect(chart("all")).toEqual([
        { start: "2025-11-01", earnings: 800 },
        { start: "2025-12-01", earnings: 0 },
        { start: "2026-01-01", earnings: 0 },
        { start: "2026-02-01", earnings: 1600 },
        { start: "2026-03-01", earnings: 0 },
        { start: "2026-04-01", earnings: 0 },
        { start: "2026-05-01", earnings: 0 },
        { start: "2026-06-01", earnings: 0 },
        { start: "2026-07-01", earnings: 0 },
      ]);
    });

    it("has only the current month for all time without sales", () => {
      expect(chart("all")).toEqual([{ start: "2026-07-01", earnings: 0 }]);
    });
  });

  describe("progress", () => {
    function overview(range: AnalyticsRange = "30d") {
      return getAnalyticsOverview(base.instructor.id, range, NOW);
    }

    it("shows a course's average progress and how many students finished", () => {
      const lessons = addLessons(base.course.id, 4);
      const halfway = createStudent("Halfway");
      const idle = createStudent("Idle");
      enroll(base.course.id);
      enroll(base.course.id, halfway.id);
      enroll(base.course.id, idle.id);
      complete(lessons);
      complete(lessons.slice(0, 2), halfway.id);

      expect(overview().courses).toMatchObject([
        { progress: { average: 50, finished: 1, enrolled: 3 } },
      ]);
    });

    it("has no progress for courses without students or without lessons", () => {
      addLessons(base.course.id, 2);
      const empty = createCourse("No Lessons");
      enroll(empty.id);

      const { courses, progress } = overview();

      expect(courses).toMatchObject([
        { title: "Test Course", progress: null },
        { title: "No Lessons", progress: null },
      ]);
      expect(progress).toBeNull();
    });

    it("leaves out the instructor's own enrollment", () => {
      const lessons = addLessons(base.course.id, 2);
      enroll(base.course.id);
      enroll(base.course.id, base.instructor.id);
      complete(lessons, base.instructor.id);

      const { courses, progress } = overview();

      expect(progress).toEqual({ average: 0, finished: 0, enrolled: 1 });
      expect(courses).toMatchObject([{ progress }]);
    });

    it("weights every enrollment equally in the overall average", () => {
      // Three students at 0% in one course and one at 100% in another. Averaging
      // the two courses instead would give 50.
      addLessons(base.course.id, 2);
      enroll(base.course.id);
      enroll(base.course.id, createStudent("Second").id);
      enroll(base.course.id, createStudent("Third").id);
      const small = createCourse("Small Course");
      const smallLessons = addLessons(small.id, 5);
      enroll(small.id);
      complete(smallLessons);

      const { courses, progress } = overview();

      expect(courses).toMatchObject([
        { progress: { average: 0, finished: 0, enrolled: 3 } },
        { progress: { average: 100, finished: 1, enrolled: 1 } },
      ]);
      expect(progress).toEqual({ average: 25, finished: 1, enrolled: 4 });
    });

    it("does not count a student as finished when progress only rounds to 100%", () => {
      const lessons = addLessons(base.course.id, 201);
      enroll(base.course.id);
      complete(lessons.slice(1));

      expect(overview().progress).toEqual({
        average: 100,
        finished: 0,
        enrolled: 1,
      });
    });

    it("measures against current lessons, ignoring the stored completion date", () => {
      const lessons = addLessons(base.course.id, 2);
      enroll(base.course.id);
      complete(lessons);
      testDb
        .update(schema.enrollments)
        .set({ completedAt: "2026-07-01T09:00:00.000Z" })
        .run();
      expect(overview().progress).toMatchObject({ average: 100, finished: 1 });

      addLessons(base.course.id, 2);

      expect(overview().progress).toMatchObject({ average: 50, finished: 0 });
    });

    it("ignores progress without an enrollment", () => {
      const lessons = addLessons(base.course.id, 2);
      enroll(base.course.id);
      complete(lessons, createStudent("Visitor").id);

      expect(overview().progress).toEqual({
        average: 0,
        finished: 0,
        enrolled: 1,
      });
    });

    it("counts repeated progress records for a lesson once", () => {
      const lessons = addLessons(base.course.id, 4);
      enroll(base.course.id);
      complete(lessons.slice(0, 2));
      complete(lessons.slice(0, 2));

      expect(overview().progress).toEqual({
        average: 50,
        finished: 0,
        enrolled: 1,
      });
    });

    it("does not count lessons that are only in progress", () => {
      const lessons = addLessons(base.course.id, 2);
      enroll(base.course.id);
      complete(lessons.slice(0, 1));
      complete(
        lessons.slice(1),
        base.user.id,
        schema.LessonProgressStatus.InProgress
      );

      expect(overview().progress).toMatchObject({ average: 50, finished: 0 });
    });

    it("includes students who joined with a team coupon", () => {
      const lessons = addLessons(base.course.id, 2);
      const { coupons } = createTeamPurchase(
        base.user.id,
        base.course.id,
        25000,
        "US",
        5
      );
      const member = createStudent("Member");
      redeemCoupon(coupons[0].code, member.id, "US");
      complete(lessons, member.id);

      // The buyer has no seat of their own.
      expect(overview().progress).toEqual({
        average: 100,
        finished: 1,
        enrolled: 1,
      });
    });
  });

  describe("other signals", () => {
    it("counts new enrollments in the range, without the instructor's own", () => {
      const first = "2026-06-16T00:00:00.000Z"; // first moment of 30 days
      const before = "2026-06-15T23:59:59.999Z";
      enroll(base.course.id, base.user.id, first);
      enroll(base.course.id, createStudent("Earlier").id, before);
      enroll(base.course.id, base.instructor.id, first);

      const newEnrollments = (range: AnalyticsRange) =>
        getAnalyticsOverview(base.instructor.id, range, NOW).newEnrollments;

      expect(newEnrollments("30d")).toBe(1);
      expect(newEnrollments("90d")).toBe(2);
      expect(newEnrollments("all")).toBe(2);
    });

    it("counts the instructor's unanswered questions", () => {
      const [lesson] = addLessons(base.course.id, 1);
      const answered = createComment(base.user.id, lesson.id, null, "Why?");
      createComment(base.instructor.id, lesson.id, answered.id, "Because.");
      createComment(base.user.id, lesson.id, null, "How?");
      const other = createUser(
        "Other Instructor",
        "other@example.com",
        schema.UserRole.Instructor
      );
      const otherCourse = createCourse("Other", { instructorId: other.id });
      const [otherLesson] = addLessons(otherCourse.id, 1);
      createComment(base.user.id, otherLesson.id, null, "Elsewhere?");

      const overview = getAnalyticsOverview(base.instructor.id, "30d", NOW);

      expect(overview.unansweredQuestions).toBe(1);
    });

    it("shows each course's average rating and number of ratings", () => {
      createCourse("Unrated");
      rateCourse(base.user.id, base.course.id, 5);
      rateCourse(createStudent("Critic").id, base.course.id, 2);

      const { courses } = getAnalyticsOverview(base.instructor.id, "30d", NOW);

      expect(courses).toMatchObject([
        { title: "Test Course", rating: { average: 3.5, count: 2 } },
        { title: "Unrated", rating: { average: null, count: 0 } },
      ]);
    });

    it("keeps progress, finishers, questions and ratings the same across ranges", () => {
      const longAgo = "2024-01-01T09:00:00.000Z";
      const lessons = addLessons(base.course.id, 2);
      const newcomer = createStudent("Newcomer");
      enroll(base.course.id, base.user.id, longAgo);
      enroll(base.course.id, newcomer.id);
      complete(lessons);
      createComment(base.user.id, lessons[0].id, null, "Anyone there?");
      testDb.update(schema.comments).set({ createdAt: longAgo }).run();
      rateCourse(base.user.id, base.course.id, 4);
      testDb
        .update(schema.courseRatings)
        .set({ createdAt: longAgo, updatedAt: longAgo })
        .run();

      const progress = { average: 50, finished: 1, enrolled: 2 };
      for (const range of ["30d", "90d", "all"] as const) {
        expect(
          getAnalyticsOverview(base.instructor.id, range, NOW)
        ).toMatchObject({
          progress,
          unansweredQuestions: 1,
          courses: [{ progress, rating: { average: 4, count: 1 } }],
        });
      }
    });
  });

  describe("having courses", () => {
    it("tells an instructor without courses from one whose courses are not listed", () => {
      const newcomer = createUser(
        "New Instructor",
        "new@example.com",
        schema.UserRole.Instructor
      );
      const before = getAnalyticsOverview(newcomer.id, "30d", NOW);

      createCourse("First Draft", {
        status: schema.CourseStatus.Draft,
        instructorId: newcomer.id,
      });
      const after = getAnalyticsOverview(newcomer.id, "30d", NOW);

      expect(before).toMatchObject({ hasCourses: false, courses: [] });
      expect(after).toMatchObject({ hasCourses: true, courses: [] });
    });

    it("tells a platform without courses from one whose courses are not listed", () => {
      testDb.delete(schema.courses).run();
      const before = getAnalyticsOverview(null, "30d", NOW);

      createCourse("First Draft", { status: schema.CourseStatus.Draft });
      const after = getAnalyticsOverview(null, "30d", NOW);

      expect(before).toMatchObject({ hasCourses: false, courses: [] });
      expect(after).toMatchObject({ hasCourses: true, courses: [] });
    });
  });

  describe("all instructors combined", () => {
    let other: ReturnType<typeof createUser>;
    let otherCourse: ReturnType<typeof createCourse>;

    beforeEach(() => {
      other = createUser(
        "Other Instructor",
        "other@example.com",
        schema.UserRole.Instructor
      );
      otherCourse = createCourse("Other Course", { instructorId: other.id });
    });

    it("covers every instructor's courses, adding up to the totals", () => {
      const [lesson] = addLessons(base.course.id, 2);
      const [otherLesson] = addLessons(otherCourse.id, 1);
      enroll(base.course.id);
      enroll(otherCourse.id);
      complete([lesson, otherLesson]);
      sell(10000);
      sell(5000, "2026-07-14T09:00:00.000Z", otherCourse.id);
      createComment(base.user.id, lesson.id, null, "First question?");
      createComment(base.user.id, otherLesson.id, null, "Second question?");

      const overview = getAnalyticsOverview(null, "30d", NOW);

      expect(overview).toMatchObject({
        totals: { gross: 15000, fee: 3000, earnings: 12000 },
        // Halfway through one course and all the way through the other.
        progress: { average: 75, finished: 1, enrolled: 2 },
        newEnrollments: 2,
        unansweredQuestions: 2,
        courses: [
          { title: "Test Course", earnings: 8000 },
          { title: "Other Course", earnings: 4000 },
        ],
      });
      expect(overview.chart.slice(-2)).toEqual([
        { start: "2026-07-14", earnings: 4000 },
        { start: "2026-07-15", earnings: 8000 },
      ]);
    });

    it("leaves out instructors' purchases and enrollments in their own courses only", () => {
      addLessons(base.course.id, 1);
      addLessons(otherCourse.id, 1);
      for (const { id } of [base.instructor, other]) {
        sell(1000, undefined, base.course.id, id);
        sell(500, undefined, otherCourse.id, id);
        enroll(base.course.id, id);
        enroll(otherCourse.id, id);
      }

      const overview = getAnalyticsOverview(null, "30d", NOW);

      // What is left is each instructor as a student of the other.
      expect(overview).toMatchObject({
        totals: { gross: 1500 },
        progress: { enrolled: 2 },
        newEnrollments: 2,
        courses: [
          { title: "Test Course", gross: 1000, progress: { enrolled: 1 } },
          { title: "Other Course", gross: 500, progress: { enrolled: 1 } },
        ],
      });
    });
  });

  describe("instructors for the picker", () => {
    it("lists everyone who owns a course once, by name, whatever their role is now", () => {
      createCourse("Second Course");
      const demoted = createStudent("Demoted");
      createCourse("Old Draft", {
        status: schema.CourseStatus.Draft,
        instructorId: demoted.id,
      });
      createUser(
        "Without Courses",
        "without@example.com",
        schema.UserRole.Instructor
      );

      expect(getAnalyticsInstructors()).toEqual([
        { id: demoted.id, name: "Demoted" },
        { id: base.instructor.id, name: "Test Instructor" },
      ]);
    });
  });

  describe("one course", () => {
    it("shows only that course's headline numbers, for the selected range", () => {
      const lessons = addLessons(base.course.id, 2);
      const second = createCourse("Second Course");
      const [secondLesson] = addLessons(second.id, 1);
      const before = "2026-06-15T23:59:59.999Z"; // just outside 30 days
      sell(4999);
      sell(10000, before);
      sell(2501, undefined, second.id);
      enroll(base.course.id);
      enroll(base.course.id, createStudent("Earlier").id, before);
      enroll(second.id);
      complete(lessons);
      createComment(base.user.id, lessons[0].id, null, "Why?");
      createComment(base.user.id, secondLesson.id, null, "How?");
      createComment(base.user.id, secondLesson.id, null, "When?");

      expect(getCourseAnalytics(base.course, "30d", NOW)).toMatchObject({
        totals: { gross: 4999, fee: 1000, earnings: 3999 },
        progress: { average: 50, finished: 1, enrolled: 2 },
        newEnrollments: 1,
        unansweredQuestions: 1,
      });
      expect(getCourseAnalytics(base.course, "all", NOW)).toMatchObject({
        totals: { gross: 14999, fee: 3000, earnings: 11999 },
        progress: { average: 50, finished: 1, enrolled: 2 },
        newEnrollments: 2,
        unansweredQuestions: 1,
      });
    });

    it("leaves out the instructor's own purchases and enrollment", () => {
      const lessons = addLessons(base.course.id, 2);
      sell(5000, undefined, base.course.id, base.instructor.id);
      enroll(base.course.id, base.instructor.id);
      complete(lessons, base.instructor.id);

      expect(getCourseAnalytics(base.course, "30d", NOW)).toMatchObject({
        totals: { gross: 0, fee: 0, earnings: 0 },
        progress: null,
        newEnrollments: 0,
      });
    });
  });

  describe("lesson drop-off", () => {
    function dropOff() {
      return getCourseAnalytics(base.course, "30d", NOW).dropOff?.modules;
    }

    it("shows how many enrolled students reached each lesson", () => {
      const lessons = addLessons(base.course.id, 2);
      for (const name of ["Second", "Third", "Fourth"]) {
        enroll(base.course.id, createStudent(name).id);
      }
      enroll(base.course.id);
      complete(lessons);

      expect(dropOff()).toMatchObject([
        {
          title: "Module 1",
          lessons: [
            { title: "Lesson 1", reached: 1, percentage: 25 },
            { title: "Lesson 2", reached: 1, percentage: 25 },
          ],
        },
      ]);
    });

    /** How many students reached each lesson, in course order. */
    function reached() {
      return dropOff()?.flatMap((module) =>
        module.lessons.map((lesson) => lesson.reached)
      );
    }

    it("counts a skipped lesson as reached once a later one is completed", () => {
      const first = addLessons(base.course.id, 2);
      const second = addLessons(base.course.id, 2);
      enroll(base.course.id);
      const skipper = createStudent("Skipper");
      enroll(base.course.id, skipper.id);
      complete([first[0]]);
      // Only the third of four lessons, in the next module.
      complete([second[0]], skipper.id);

      expect(reached()).toEqual([2, 1, 1, 0]);
    });

    it("orders lessons by module position, then lesson position", () => {
      const last = addLessons(base.course.id, 2);
      const first = addLessons(base.course.id, 2);
      testDb
        .update(schema.modules)
        .set({ title: "Moved to the end", position: 9 })
        .where(eq(schema.modules.id, last[0].moduleId))
        .run();
      testDb
        .update(schema.lessons)
        .set({ title: "Moved up", position: 0 })
        .where(eq(schema.lessons.id, first[1].id))
        .run();
      enroll(base.course.id);
      complete([first[0]]);

      expect(dropOff()).toMatchObject([
        {
          title: "Module 2",
          lessons: [
            { title: "Moved up", reached: 1 },
            { title: "Lesson 1", reached: 1 },
          ],
        },
        {
          title: "Moved to the end",
          lessons: [
            { title: "Lesson 1", reached: 0 },
            { title: "Lesson 2", reached: 0 },
          ],
        },
      ]);
    });

    it("only counts completed lessons of enrolled students, without the instructor", () => {
      const lessons = addLessons(base.course.id, 2);
      enroll(base.course.id);
      enroll(base.course.id, base.instructor.id);
      complete(lessons, base.instructor.id);
      complete(lessons, createStudent("Visitor").id);
      complete([lessons[0], lessons[0]]);
      complete(
        [lessons[1]],
        base.user.id,
        schema.LessonProgressStatus.InProgress
      );

      expect(reached()).toEqual([1, 0]);
    });

    /**
     * Enrolls one student per entry, who completes that many lessons from the
     * start of a five-lesson course.
     */
    function enrollStudentsStoppingAfter(completedCounts: number[]) {
      const lessons = addLessons(base.course.id, 5);
      completedCounts.forEach((count, i) => {
        const student = createStudent(`Student${i}`);
        enroll(base.course.id, student.id);
        complete(lessons.slice(0, count), student.id);
      });
    }

    function falls() {
      return dropOff()?.flatMap((module) =>
        module.lessons.map(({ fall, highlighted }) => ({ fall, highlighted }))
      );
    }

    it("highlights the three largest falls, comparing the first lesson with everyone enrolled", () => {
      // Reached: 8, 7, 4, 2 and 2 of 10 students.
      enrollStudentsStoppingAfter([0, 0, 1, 2, 2, 2, 3, 3, 5, 5]);

      expect(reached()).toEqual([8, 7, 4, 2, 2]);
      expect(falls()).toEqual([
        { fall: 2, highlighted: true },
        { fall: 1, highlighted: false },
        { fall: 3, highlighted: true },
        { fall: 2, highlighted: true },
        { fall: 0, highlighted: false },
      ]);
    });

    it("gives ties to the earlier lesson", () => {
      // One student stops before each lesson, so every fall is the same.
      enrollStudentsStoppingAfter([0, 1, 2, 3, 4]);

      expect(falls()).toEqual([
        { fall: 1, highlighted: true },
        { fall: 1, highlighted: true },
        { fall: 1, highlighted: true },
        { fall: 1, highlighted: false },
        { fall: 1, highlighted: false },
      ]);
    });

    it("never highlights a lesson without a fall", () => {
      enrollStudentsStoppingAfter([5, 5, 3]);

      expect(falls()).toEqual([
        { fall: 0, highlighted: false },
        { fall: 0, highlighted: false },
        { fall: 0, highlighted: false },
        { fall: 1, highlighted: true },
        { fall: 0, highlighted: false },
      ]);
    });

    it("has nothing to show for a course without students or without lessons", () => {
      const empty = createCourse("No Lessons");
      enroll(empty.id);
      addLessons(base.course.id, 2);
      enroll(base.course.id, base.instructor.id);

      expect(getCourseAnalytics(empty, "30d", NOW).dropOff).toBeNull();
      expect(getCourseAnalytics(base.course, "30d", NOW).dropOff).toBeNull();
    });

    it("covers all time, whatever the range", () => {
      const lessons = addLessons(base.course.id, 2);
      enroll(base.course.id, base.user.id, "2024-01-01T09:00:00.000Z");
      complete([lessons[0]]);

      for (const range of ["30d", "90d", "all"] as const) {
        expect(
          getCourseAnalytics(base.course, range, NOW).dropOff
        ).toMatchObject({
          enrolled: 1,
          modules: [{ lessons: [{ reached: 1 }, { reached: 0 }] }],
        });
      }
    });
  });
});
