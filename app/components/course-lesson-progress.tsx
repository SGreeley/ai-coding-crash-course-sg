import type { getCourseLessonProgress } from "~/services/courseAnalytics.server";

export function CourseLessonProgress({
  rows,
  hasEnrollments,
}: {
  rows: ReturnType<typeof getCourseLessonProgress>;
  hasEnrollments: boolean;
}) {
  return (
    <section aria-labelledby="lesson-progress-heading" className="space-y-2">
      <h2 id="lesson-progress-heading" className="text-xl font-semibold">
        Lesson progress
      </h2>
      {rows.length === 0 ? (
        <p>This course has no lessons.</p>
      ) : !hasEnrollments ? (
        <p>Lesson progress is unavailable for an empty enrollment group.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            For the first lesson, Reached without completing counts students who
            started that lesson and haven&apos;t completed it. For each later
            lesson, it counts students who completed the immediately preceding
            lesson and haven&apos;t completed this one.
          </p>
          <table className="w-full text-sm">
            <caption className="py-2 text-left text-muted-foreground">
              Current lesson progress for selected students
            </caption>
            <thead>
              <tr className="border-b">
                <th scope="col" className="px-2 py-2 text-left">
                  Module
                </th>
                <th scope="col" className="px-2 py-2 text-left">
                  Lesson
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  Completed
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  Reached without completing
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.lessonId} className="border-b">
                  <td className="px-2 py-2">{row.moduleTitle}</td>
                  <th scope="row" className="px-2 py-2 text-left font-medium">
                    {row.lessonTitle}
                  </th>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {row.completed}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {row.reachedWithoutCompleting}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
