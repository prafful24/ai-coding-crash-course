import type { ReactNode } from "react";
import {
  Link,
  isRouteErrorResponse,
  useLocation,
  useSearchParams,
} from "react-router";
import { AlertTriangle } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import {
  ANALYTICS_RANGES,
  PLATFORM_FEE_RATE,
  type AnalyticsRange,
} from "~/lib/analytics";
import { cn, formatMoney } from "~/lib/utils";
import type {
  HeadlineNumbers as HeadlineData,
  ProgressSummary,
} from "~/services/analyticsService";

// Shared by the analytics overview and the course analytics page.

const ALL_TIME = ANALYTICS_RANGES.all.label;

export const PLATFORM_FEE_LABEL = `Platform fee (${PLATFORM_FEE_RATE * 100}%)`;

/** Admins are looking at someone else's earnings. */
export function getEarningsLabel(isAdmin: boolean) {
  return isAdmin ? "Instructor earnings" : "Your earnings";
}

export function RangePicker({ selected }: { selected: AnalyticsRange }) {
  const [searchParams] = useSearchParams();

  function searchFor(range: AnalyticsRange) {
    const next = new URLSearchParams(searchParams);
    next.set("range", range);
    return `?${next}`;
  }

  return (
    <nav
      aria-label="Time range"
      className="inline-flex rounded-lg bg-muted p-1 text-sm font-medium"
    >
      {(Object.keys(ANALYTICS_RANGES) as AnalyticsRange[]).map((range) => (
        <Link
          key={range}
          to={searchFor(range)}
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
export function Dash({ meaning }: { meaning: string }) {
  return (
    <span className="text-muted-foreground">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{meaning}</span>
    </span>
  );
}

export function finishedLabel({ finished, enrolled }: ProgressSummary) {
  return `${finished} of ${enrolled} finished`;
}

/** The numbers at the top of both pages. */
export function HeadlineNumbers({
  range,
  earningsLabel,
  totals,
  progress,
  newEnrollments,
  unansweredQuestions,
}: HeadlineData & { range: AnalyticsRange; earningsLabel: string }) {
  const { days, label } = ANALYTICS_RANGES[range];

  return (
    <>
      <Card>
        <CardContent>
          <h2 className="text-sm font-medium text-muted-foreground">
            {earningsLabel}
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
              <dt className="text-muted-foreground">{PLATFORM_FEE_LABEL}</dt>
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
    </>
  );
}

export function AnalyticsError({ error }: { error: unknown }) {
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
