// ─── Monthly Enrollment Analytics ───
// Counts the selected enrollments across consecutive UTC calendar months.

import type { parseEnrollmentDateFilter } from "~/lib/enrollment-date-filter";

export function getMonthlyEnrollments(
  selectedEnrollments: ReadonlyArray<{ enrolledAt: string }> | null,
  filter: ReturnType<typeof parseEnrollmentDateFilter>
) {
  if (!selectedEnrollments?.length) return [];

  const counts = new Map<string, number>();
  for (const { enrolledAt } of selectedEnrollments) {
    const month = enrolledAt.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }

  const enrollmentMonths = [...counts.keys()].sort();
  const [firstMonth, lastMonth] =
    filter.kind === "range"
      ? [filter.start.slice(0, 7), filter.end.slice(0, 7)]
      : [enrollmentMonths[0], enrollmentMonths[enrollmentMonths.length - 1]];
  const cursor = new Date(`${firstMonth}-01T00:00:00.000Z`);
  const end = Date.parse(`${lastMonth}-01T00:00:00.000Z`);
  const months = [];
  while (cursor.getTime() <= end) {
    const month = cursor.toISOString().slice(0, 7);
    months.push({ month, count: counts.get(month) ?? 0 });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}
