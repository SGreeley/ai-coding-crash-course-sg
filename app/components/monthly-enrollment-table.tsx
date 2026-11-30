import type { getMonthlyEnrollments } from "~/services/monthlyEnrollmentAnalytics.server";

const monthFormat = new Intl.DateTimeFormat("en", {
  month: "long",
  timeZone: "UTC",
});

export function MonthlyEnrollmentTable({
  monthlyEnrollments,
}: {
  monthlyEnrollments: ReturnType<typeof getMonthlyEnrollments>;
}) {
  if (monthlyEnrollments.length === 0) return null;

  return (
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
  );
}
