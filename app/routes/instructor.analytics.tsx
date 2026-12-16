import { useId } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { GraduationCap, Plus } from "lucide-react";
import type { Route } from "./+types/instructor.analytics";
import {
  AnalyticsError,
  Dash,
  HeadlineNumbers,
  PLATFORM_FEE_LABEL,
  RangePicker,
  getEarningsLabel,
  finishedLabel,
} from "~/components/analytics";
import { EarningsChart } from "~/components/earnings-chart";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Skeleton } from "~/components/ui/skeleton";
import { CourseStatus } from "~/db/schema";
import { requireInstructorOrAdmin } from "~/lib/access.server";
import {
  ANALYTICS_RANGES,
  parseAnalyticsRange,
  type ChartPeriod,
} from "~/lib/analytics";
import { formatMoney } from "~/lib/utils";
import {
  getAnalyticsInstructors,
  getAnalyticsOverview,
} from "~/services/analyticsService";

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
  const { userId, isAdmin } = await requireInstructorOrAdmin(request);
  const { searchParams } = new URL(request.url);
  const range = parseAnalyticsRange(searchParams.get("range"));

  // Only admins can choose whose data to see. Unknown instructors get everyone.
  const instructors = isAdmin ? getAnalyticsInstructors() : [];
  const selected = instructors.find(
    ({ id }) => String(id) === searchParams.get("instructor")
  );
  const instructorId = isAdmin ? (selected?.id ?? null) : userId;

  return {
    isAdmin,
    instructors,
    instructorId,
    range,
    ...getAnalyticsOverview(instructorId, range, new Date()),
  };
}

const ALL_INSTRUCTORS = "all";

function InstructorPicker({
  instructors,
  selected,
}: {
  instructors: { id: number; name: string }[];
  selected: number | null;
}) {
  const [, setSearchParams] = useSearchParams();
  const id = useId();

  function handleChange(value: string) {
    setSearchParams(
      (params) => {
        if (value === ALL_INSTRUCTORS) params.delete("instructor");
        else params.set("instructor", value);
        return params;
      },
      { preventScrollReset: true }
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id}>Instructor</Label>
      <Select
        value={selected === null ? ALL_INSTRUCTORS : String(selected)}
        onValueChange={handleChange}
      >
        <SelectTrigger id={id} className="w-52">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_INSTRUCTORS}>All instructors</SelectItem>
          {instructors.map((instructor) => (
            <SelectItem key={instructor.id} value={String(instructor.id)}>
              {instructor.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export default function InstructorAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const {
    isAdmin,
    instructors,
    instructorId,
    range,
    hasCourses,
    totals,
    progress,
    newEnrollments,
    unansweredQuestions,
    courses,
    chart,
  } = loaderData;
  const { period } = ANALYTICS_RANGES[range];
  // Course pages keep the whole query, so that going back restores this view.
  const { search } = useLocation();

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
            {isAdmin
              ? "See how instructors' courses are doing"
              : "See how your courses are doing"}
          </p>
        </div>
        {hasCourses && (
          <div className="flex flex-wrap items-center gap-4">
            {isAdmin && (
              <InstructorPicker
                instructors={instructors}
                selected={instructorId}
              />
            )}
            <RangePicker selected={range} />
          </div>
        )}
      </div>

      {!hasCourses ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <GraduationCap className="mb-4 size-12 text-muted-foreground/50" />
          <h2 className="text-lg font-medium">No courses yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {isAdmin
              ? "Analytics appear here once an instructor creates a course."
              : "Create your first course to start earning."}
          </p>
          {!isAdmin && (
            <Button asChild className="mt-4">
              <Link to="/instructor/new">
                <Plus className="mr-2 size-4" />
                Create Course
              </Link>
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <HeadlineNumbers
            range={range}
            earningsLabel={getEarningsLabel(isAdmin)}
            totals={totals}
            progress={progress}
            newEnrollments={newEnrollments}
            unansweredQuestions={unansweredQuestions}
          />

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
                        {PLATFORM_FEE_LABEL}
                      </th>
                      <th
                        scope="col"
                        className="py-3 pl-4 text-right font-medium"
                      >
                        {getEarningsLabel(isAdmin)}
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
                          <Link
                            to={`/instructor/${course.courseId}/analytics${search}`}
                            className="underline underline-offset-4 hover:no-underline"
                          >
                            {course.title}
                          </Link>{" "}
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
  return <AnalyticsError error={error} />;
}
