import { Link } from "react-router";
import type { getMonthlyEnrollments } from "~/services/monthlyEnrollmentAnalytics.server";

const monthFormat = new Intl.DateTimeFormat("en", {
  month: "long",
  timeZone: "UTC",
});

export function MonthlyEnrollmentTable({
  monthlyEnrollments,
  page,
  totalPages,
  dateSearch,
}: {
  monthlyEnrollments: ReturnType<typeof getMonthlyEnrollments>["rows"];
  page: number;
  totalPages: number;
  dateSearch: string;
}) {
  if (monthlyEnrollments.length === 0) return null;

  function pageSearch(pageNumber: number) {
    const search = new URLSearchParams(dateSearch);
    if (pageNumber > 1) search.set("monthPage", String(pageNumber));
    return search.toString();
  }

  return (
    <div className="space-y-2">
      {totalPages > 1 && (
        <nav
          aria-label="Monthly enrollment pages"
          className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"
        >
          <p role="status" aria-atomic="true">
            Month page {page} of {totalPages}
          </p>
          {page > 1 && (
            <Link
              to={{ search: pageSearch(page - 1) }}
              className="underline underline-offset-4"
            >
              Previous months
            </Link>
          )}
          {page < totalPages && (
            <Link
              to={{ search: pageSearch(page + 1) }}
              className="underline underline-offset-4"
            >
              Next months
            </Link>
          )}
        </nav>
      )}
      <table className="w-full max-w-md">
        <caption className="pb-2 text-left font-medium">
          Monthly enrollments (UTC)
        </caption>
        <thead>
          <tr className="border-b">
            <th scope="col" className="py-2 text-left">
              Month
            </th>
            <th scope="col" className="py-2 text-right">
              Enrolled students
            </th>
          </tr>
        </thead>
        <tbody>
          {monthlyEnrollments.map(({ month, count }) => (
            <tr key={month} className="border-b">
              <th scope="row" className="py-2 text-left font-normal">
                <time dateTime={month}>
                  {monthFormat.format(new Date(`${month}-01T00:00:00.000Z`))}{" "}
                  {month.slice(0, 4)}
                </time>
              </th>
              <td className="py-2 text-right tabular-nums">{count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
