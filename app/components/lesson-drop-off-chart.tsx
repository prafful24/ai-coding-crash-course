import { TrendingDown } from "lucide-react";
import { cn } from "~/lib/utils";
import type { ModuleDropOff } from "~/services/analyticsService";

function fallLabel(fall: number, isFirst: boolean) {
  const students = `${fall} ${fall === 1 ? "student" : "students"}`;
  return isFirst
    ? `${students} fewer than enrolled`
    : `${students} fewer than the previous lesson`;
}

/**
 * One bar per lesson, showing how many enrolled students reached it. The bars are
 * decorative to assistive technology, because every value is also text.
 */
export function LessonDropOffChart({
  modules,
  enrolled,
}: {
  /** In course order. */
  modules: ModuleDropOff[];
  enrolled: number;
}) {
  const firstLessonId = modules[0]?.lessons[0]?.lessonId;

  return (
    <div className="space-y-8">
      {modules.map((module) => (
        <section key={module.moduleId}>
          <h3 className="mb-3 text-sm font-semibold">{module.title}</h3>
          <ol className="space-y-4">
            {module.lessons.map((lesson) => (
              <li key={lesson.lessonId} className="text-sm">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="min-w-0 break-words">{lesson.title}</span>
                  <span className="shrink-0 tabular-nums">
                    <span className="font-medium">{lesson.percentage}%</span>{" "}
                    <span className="text-muted-foreground">
                      ({lesson.reached} of {enrolled})
                    </span>
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="mt-1.5 h-3 overflow-hidden rounded-sm bg-muted"
                >
                  <div
                    className={cn(
                      "h-full rounded-sm",
                      lesson.highlighted
                        ? "bg-chart-1 dark:bg-chart-5"
                        : "bg-chart-2"
                    )}
                    style={{ width: `${(lesson.reached / enrolled) * 100}%` }}
                  />
                </div>
                {lesson.highlighted && (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium">
                    <TrendingDown
                      aria-hidden="true"
                      className="size-4 shrink-0 text-chart-1 dark:text-chart-5"
                    />
                    Big fall:{" "}
                    {fallLabel(lesson.fall, lesson.lessonId === firstLessonId)}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
