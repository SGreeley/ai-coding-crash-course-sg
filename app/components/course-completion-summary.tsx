import type { getCourseCompletion } from "~/services/courseAnalytics.server";

const percent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});

export function CourseCompletionSummary({
  completion,
}: {
  completion: ReturnType<typeof getCourseCompletion>;
}) {
  return (
    <section aria-labelledby="course-completion-heading" className="space-y-2">
      <h2 id="course-completion-heading" className="text-xl font-semibold">
        Course completion
      </h2>
      {completion.kind !== "no-lessons" && (
        <dl className="grid gap-2 sm:grid-cols-3">
          <div>
            <dt>Haven&apos;t started</dt>
            <dd className="font-semibold">{completion.notStarted}</dd>
          </div>
          <div>
            <dt>Started but haven&apos;t finished</dt>
            <dd className="font-semibold">{completion.started}</dd>
          </div>
          <div>
            <dt>Completed</dt>
            <dd className="font-semibold">{completion.completed}</dd>
          </div>
        </dl>
      )}
      {completion.kind === "available" && (
        <p className="font-medium">
          Course completion rate is {percent.format(completion.rate)}.
        </p>
      )}
      {completion.kind === "no-lessons" && (
        <p>
          The completion rate is unavailable because the course has no lessons.
        </p>
      )}
      {completion.kind === "no-enrollments" && (
        <p>The completion rate is unavailable for an empty enrollment group.</p>
      )}
      <p className="text-sm text-muted-foreground">
        Completion uses the current course lessons. Adding or removing lessons
        can change the rate.
      </p>
    </section>
  );
}
