import type { ReactNode } from "react";
import { Link, isRouteErrorResponse, useLocation } from "react-router";
import { AlertTriangle, GraduationCap, Plus } from "lucide-react";
import type { Route } from "./+types/instructor.analytics";
import { EarningsChart } from "~/components/earnings-chart";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";
import { CourseStatus } from "~/db/schema";
import { requireInstructorOrAdmin } from "~/lib/access.server";
import {
  ANALYTICS_RANGES,
  PLATFORM_FEE_RATE,
  parseAnalyticsRange,
  type AnalyticsRange,
  type ChartPeriod,
} from "~/lib/analytics";
import { cn, formatMoney } from "~/lib/utils";
import {
  getAnalyticsOverview,
  type ProgressSummary,
} from "~/services/analyticsService";

const ALL_TIME = ANALYTICS_RANGES.all.label;

const PERIOD_DESCRIPTIONS: Record<ChartPeriod, string> = {
  day: "By day",
  week: "By week, starting Monday",
  month: "By month",
};

export function meta() {
  return [
    { title: "Analytics — Cadence" },
    { name: "description", content: "See how your courses are doing" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { userId } = await requireInstructorOrAdmin(request);
  const range = parseAnalyticsRange(
    new URL(request.url).searchParams.get("range")
  );

  return { range, ...getAnalyticsOverview(userId, range, new Date()) };
}

function RangePicker({ selected }: { selected: AnalyticsRange }) {
  return (
    <nav
      aria-label="Time range"
      className="inline-flex rounded-lg bg-muted p-1 text-sm font-medium"
    >
      {(Object.keys(ANALYTICS_RANGES) as AnalyticsRange[]).map((range) => (
        <Link
          key={range}
          to={`?range=${range}`}
          preventScrollReset
          aria-current={range === selected ? "true" : undefined}
          className={cn(
            "rounded-md px-3 py-1.5 transition-colors",
            range === selected
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {ANALYTICS_RANGES[range].label}
        </Link>
      ))}
    </nav>
  );
}

/** One headline number, with a note on the dates it covers. */
function Stat({
  label,
  period,
  value,
  detail,
}: {
  label: string;
  period: string;
  value: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <Card>
      <CardContent>
        <h2 className="text-sm font-medium text-muted-foreground">{label}</h2>
        <p className="mt-1 text-3xl font-bold tabular-nums">{value}</p>
        {detail && <p className="mt-1 text-sm">{detail}</p>}
        <p className="mt-1 text-xs text-muted-foreground">{period}</p>
      </CardContent>
    </Card>
  );
}

/** Stands in for a number that has nothing to measure, where 0 would mislead. */
function Dash({ meaning }: { meaning: string }) {
  return (
    <span className="text-muted-foreground">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{meaning}</span>
    </span>
  );
}

function finishedLabel({ finished, enrolled }: ProgressSummary) {
  return `${finished} of ${enrolled} finished`;
}

export default function InstructorAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const {
    range,
    ownsCourses,
    totals,
    progress,
    newEnrollments,
    unansweredQuestions,
    courses,
    chart,
  } = loaderData;
  const { period, days, label } = ANALYTICS_RANGES[range];
  const feeLabel = `Platform fee (${PLATFORM_FEE_RATE * 100}%)`;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Home
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Analytics</span>
      </nav>

      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Analytics</h1>
          <p className="mt-1 text-muted-foreground">
            See how your courses are doing
          </p>
        </div>
        {ownsCourses && <RangePicker selected={range} />}
      </div>

      {!ownsCourses ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <GraduationCap className="mb-4 size-12 text-muted-foreground/50" />
          <h2 className="text-lg font-medium">No courses yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Create your first course to start earning.
          </p>
          <Button asChild className="mt-4">
            <Link to="/instructor/new">
              <Plus className="mr-2 size-4" />
              Create Course
            </Link>
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardContent>
              <h2 className="text-sm font-medium text-muted-foreground">
                Your earnings
              </h2>
              <p className="mt-1 text-4xl font-bold tabular-nums">
                {formatMoney(totals.earnings)}
              </p>
              <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 text-sm">
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">Gross sales</dt>
                  <dd className="font-medium tabular-nums">
                    {formatMoney(totals.gross)}
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">{feeLabel}</dt>
                  <dd className="font-medium tabular-nums">
                    {formatMoney(totals.fee)}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <div className="grid gap-6 sm:grid-cols-3">
            <Stat
              label="Average progress"
              period={ALL_TIME}
              value={
                progress ? (
                  `${progress.average}%`
                ) : (
                  <Dash meaning="No progress yet" />
                )
              }
              detail={progress && finishedLabel(progress)}
            />
            <Stat
              label="New enrollments"
              period={days === null ? ALL_TIME : `Last ${label}`}
              value={newEnrollments}
            />
            <Stat
              label="Unanswered questions"
              period={ALL_TIME}
              value={unansweredQuestions}
              detail={
                <Link
                  to="/instructor/questions"
                  className="font-medium underline underline-offset-4 hover:no-underline"
                >
                  View questions
                </Link>
              }
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Earnings over time</h2>
              </CardTitle>
              <CardDescription>
                {PERIOD_DESCRIPTIONS[period]}. Dates are in UTC.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <EarningsChart data={chart} period={period} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Courses</h2>
              </CardTitle>
              <CardDescription>
                Progress and ratings are all-time.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {courses.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Courses appear here once they are published.
                </p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th scope="col" className="py-3 pr-4 font-medium">
                        Course
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-3 text-right font-medium"
                      >
                        Average progress
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-3 text-right font-medium"
                      >
                        Rating
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-3 text-right font-medium"
                      >
                        Gross sales
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-3 text-right font-medium"
                      >
                        {feeLabel}
                      </th>
                      <th
                        scope="col"
                        className="py-3 pl-4 text-right font-medium"
                      >
                        Your earnings
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {courses.map((course) => (
                      <tr
                        key={course.courseId}
                        className="border-b last:border-0"
                      >
                        <th
                          scope="row"
                          className="py-3 pr-4 text-left font-medium"
                        >
                          {course.title}{" "}
                          {course.status !== CourseStatus.Published && (
                            <span className="ml-1 rounded-full bg-muted px-2 py-0.5 text-xs capitalize text-muted-foreground">
                              {course.status}
                            </span>
                          )}
                        </th>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {course.progress ? (
                            <>
                              {course.progress.average}%
                              <span className="block whitespace-nowrap text-xs text-muted-foreground">
                                {finishedLabel(course.progress)}
                              </span>
                            </>
                          ) : (
                            <Dash meaning="No progress yet" />
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {course.rating.average === null ? (
                            <Dash meaning="No ratings yet" />
                          ) : (
                            <>
                              {course.rating.average.toFixed(1)}
                              <span className="block whitespace-nowrap text-xs text-muted-foreground">
                                {course.rating.count}{" "}
                                {course.rating.count === 1
                                  ? "rating"
                                  : "ratings"}
                              </span>
                            </>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatMoney(course.gross)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatMoney(course.fee)}
                        </td>
                        <td className="py-3 pl-4 text-right font-medium tabular-nums">
                          {formatMoney(course.earnings)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

export function HydrateFallback() {
  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <Skeleton className="mb-6 h-4 w-40" />
      <Skeleton className="mb-2 h-9 w-48" />
      <Skeleton className="mb-8 h-5 w-72" />
      <div className="space-y-6">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-80 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const { pathname, search } = useLocation();
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading your analytics.";
  let signedOut = false;

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
      message = "Sign in to see your analytics.";
      signedOut = true;
    } else if (error.status === 403) {
      title = "Access denied";
      message =
        typeof error.data === "string"
          ? error.data
          : "You don't have access to this page.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <Button asChild>
          {signedOut ? (
            <Link
              to={`/login?redirectTo=${encodeURIComponent(pathname + search)}`}
            >
              Sign in
            </Link>
          ) : (
            <Link to="/courses">Browse Courses</Link>
          )}
        </Button>
      </div>
    </div>
  );
}
