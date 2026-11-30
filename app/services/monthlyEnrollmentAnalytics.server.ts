// ─── Monthly Enrollment Analytics ───
// Counts the selected enrollments across consecutive UTC calendar months.

import type { EnrollmentDateFilter } from "~/lib/enrollment-date-filter";
import type { getCourseEnrollmentSelection } from "./enrollmentService";

const monthsPerPage = 60;

function monthIndex(month: string) {
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
}

export function getMonthlyEnrollments(
  selection: ReturnType<typeof getCourseEnrollmentSelection>,
  filter: EnrollmentDateFilter,
  requestedPage: number
) {
  const { students, firstMonth, lastMonth } = selection;
  if (firstMonth === undefined || lastMonth === undefined) {
    return { rows: [], page: 1, totalPages: 0 };
  }

  const first = monthIndex(filter.kind === "range" ? filter.start : firstMonth);
  const last = monthIndex(filter.kind === "range" ? filter.end : lastMonth);
  const totalPages = Math.ceil((last - first + 1) / monthsPerPage);
  const page = Number.isSafeInteger(requestedPage)
    ? Math.min(Math.max(requestedPage, 1), totalPages)
    : 1;
  const firstOnPage = first + (page - 1) * monthsPerPage;
  const lastOnPage = Math.min(firstOnPage + monthsPerPage - 1, last);

  const counts = new Map<number, number>();
  for (const { enrolledAt } of students) {
    const month = monthIndex(enrolledAt);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }

  const rows = [];
  for (let index = firstOnPage; index <= lastOnPage; index++) {
    const year = String(Math.floor(index / 12)).padStart(4, "0");
    const month = String((index % 12) + 1).padStart(2, "0");
    rows.push({ month: `${year}-${month}`, count: counts.get(index) ?? 0 });
  }
  return { rows, page, totalPages };
}
