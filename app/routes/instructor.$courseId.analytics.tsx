import { Link, data, useLocation } from "react-router";
import { FileEdit, Users } from "lucide-react";
import type { Route } from "./+types/instructor.$courseId.analytics";
import {
  AnalyticsError,
  HeadlineNumbers,
  RangePicker,
  getEarningsLabel,
} from "~/components/analytics";
import { LessonDropOffChart } from "~/components/lesson-drop-off-chart";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";
import { requireStaff } from "~/lib/access.server";
import { parseAnalyticsRange } from "~/lib/analytics";
import { getCourseAnalytics } from "~/services/analyticsService";
import { getCourseById } from "~/services/courseService";

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.course.title ?? "Course";
  return [
    { title: `Analytics: ${title} — Cadence` },
    { name: "description", content: `See how ${title} is doing` },
  ];
}

export async function loader({ params, request }: Route.LoaderArgs) {
  const courseId = Number(params.courseId);
  if (!Number.isInteger(courseId)) {
    throw data("Invalid course ID.", { status: 400 });
  }

  const course = getCourseById(courseId);
  if (!course) {
    throw data("Course not found.", { status: 404 });
  }

  const { isAdmin } = await requireStaff(request, courseId);
  const range = parseAnalyticsRange(
    new URL(request.url).searchParams.get("range")
  );

  return {
    course: { id: course.id, title: course.title },
    isAdmin,
    range,
    ...getCourseAnalytics(course, range, new Date()),
  };
}

export default function CourseAnalytics({ loaderData }: Route.ComponentProps) {
  const {
    course,
    isAdmin,
    range,
    totals,
    progress,
    newEnrollments,
    unansweredQuestions,
    dropOff,
  } = loaderData;
  // Going back keeps the range and, for admins, the selected instructor.
  const { search } = useLocation();

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Home
        </Link>
        <span className="mx-2">/</span>
        <Link
          to={`/instructor/analytics${search}`}
          className="hover:text-foreground"
        >
          Analytics
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">{course.title}</span>
      </nav>

      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">{course.title}</h1>
          <p className="mt-1 text-muted-foreground">
            See how this course is doing and where students stop
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to={`/instructor/${course.id}/students`}>
                <Users className="size-4" />
                View students
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to={`/instructor/${course.id}`}>
                <FileEdit className="size-4" />
                Edit course
              </Link>
            </Button>
          </div>
        </div>
        <RangePicker selected={range} />
      </div>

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
              <h2>Lesson drop-off</h2>
            </CardTitle>
            <CardDescription>
              The percentage of enrolled students who reached each lesson, with
              the biggest falls highlighted. A student has reached a lesson if
              they completed it or any later one.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {dropOff ? (
              <>
                <p className="mb-6 rounded-md bg-muted px-4 py-3 text-sm">
                  These figures are all-time and include students who are still
                  active, so a fall does not always mean that students quit.
                </p>
                <LessonDropOffChart
                  modules={dropOff.modules}
                  enrolled={dropOff.enrolled}
                />
              </>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Nothing to show yet. Drop-off appears once this course has both
                lessons and enrolled students.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function HydrateFallback() {
  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <Skeleton className="mb-6 h-4 w-56" />
      <Skeleton className="mb-2 h-9 w-72" />
      <Skeleton className="mb-8 h-5 w-80" />
      <div className="space-y-6">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <AnalyticsError error={error} />;
}
