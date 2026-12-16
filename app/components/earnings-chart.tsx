import type { ChartPeriod } from "~/lib/analytics";
import { formatMoney } from "~/lib/utils";

const MAX_AXIS_LABELS = 6;

// Fixed locale and time zone, so the server and the browser render the same text.
const dayFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const monthFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function axisLabel(start: string, period: ChartPeriod) {
  return (period === "month" ? monthFormat : dayFormat).format(new Date(start));
}

function fullLabel(start: string, period: ChartPeriod) {
  const label = axisLabel(start, period);
  return period === "week" ? `Week of ${label}` : label;
}

/**
 * Bar chart of earnings over time. Periods without sales keep their place as an
 * empty slot. The bars are decorative to assistive technology — the table
 * underneath carries the same values as text.
 */
export function EarningsChart({
  data,
  period,
}: {
  /** One entry per period, oldest first. `start` is a UTC YYYY-MM-DD date. */
  data: { start: string; earnings: number }[];
  period: ChartPeriod;
}) {
  const max = Math.max(0, ...data.map((entry) => entry.earnings));
  const labelEvery = Math.ceil(data.length / MAX_AXIS_LABELS);

  return (
    <div>
      {max === 0 ? (
        <p className="flex h-48 items-center justify-center text-sm text-muted-foreground">
          No earnings in this period.
        </p>
      ) : (
        <div aria-hidden="true" className="flex gap-3 pr-6">
          <div className="flex h-48 flex-col justify-between text-right text-xs tabular-nums text-muted-foreground">
            <span className="-translate-y-1/2">{formatMoney(max)}</span>
            <span className="translate-y-1/2">{formatMoney(0)}</span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex h-48 border-y">
              {data.map((entry) => (
                <div
                  key={entry.start}
                  title={`${fullLabel(entry.start, period)}: ${formatMoney(entry.earnings)}`}
                  className="flex h-full min-w-0 flex-1 items-end justify-center px-px hover:bg-muted"
                >
                  {entry.earnings > 0 && (
                    <div
                      className="min-h-0.5 w-full max-w-12 rounded-t-sm bg-chart-1"
                      style={{ height: `${(entry.earnings / max) * 100}%` }}
                    />
                  )}
                </div>
              ))}
            </div>

            <div className="mt-2 flex h-4 text-xs text-muted-foreground">
              {data.map((entry, i) => (
                <div key={entry.start} className="relative min-w-0 flex-1">
                  {i % labelEvery === 0 && (
                    <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">
                      {axisLabel(entry.start, period)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <details className="mt-6 text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Show values as a table
        </summary>
        <table className="mt-3 w-full">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th scope="col" className="py-2 font-medium">
                Period
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Earnings
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((entry) => (
              <tr key={entry.start} className="border-b last:border-0">
                <th scope="row" className="py-2 text-left font-normal">
                  {fullLabel(entry.start, period)}
                </th>
                <td className="py-2 text-right tabular-nums">
                  {formatMoney(entry.earnings)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
