import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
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
import { getAnalyticsOverview } from "./analyticsService";
import { redeemCoupon } from "./couponService";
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

function enroll(courseId: number, userId = base.user.id) {
  return testDb
    .insert(schema.enrollments)
    .values({ userId, courseId })
    .returning()
    .get();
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

  describe("owning courses", () => {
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

      expect(before).toMatchObject({ ownsCourses: false, courses: [] });
      expect(after).toMatchObject({ ownsCourses: true, courses: [] });
    });
  });
});
