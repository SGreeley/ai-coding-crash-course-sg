import { useEffect, useState } from "react";
import { data, Form, Link, useLocation } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/instructor.$courseId.analytics";
import { CourseCompletionSummary } from "~/components/course-completion-summary";
import { CourseLessonProgress } from "~/components/course-lesson-progress";
import { MonthlyEnrollmentTable } from "~/components/monthly-enrollment-table";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { requireStaff } from "~/lib/access.server";
import {
  formatEnrollmentDateFilter,
  parseEnrollmentDateFilter,
} from "~/lib/enrollment-date-filter";
import { parseParams } from "~/lib/validation";
import {
  getCourseAnalyticsProgress,
  getCourseCompletion,
  getCourseLessonProgress,
} from "~/services/courseAnalytics.server";
import { getCourseById } from "~/services/courseService";
import { getCourseEnrollmentSelection } from "~/services/enrollmentService";
import { getMonthlyEnrollments } from "~/services/monthlyEnrollmentAnalytics.server";

const courseParams = z.object({ courseId: z.coerce.number().int().positive() });
const privateHeaders = { "Cache-Control": "private, no-store" };

export function headers() {
  return privateHeaders;
}

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.course.title;
  return [
    {
      title: title ? `Analytics for ${title} — Cadence` : "Analytics — Cadence",
    },
  ];
}

export async function loader({ params, request }: Route.LoaderArgs) {
  const { courseId } = parseParams(params, courseParams);
  await requireStaff(request, courseId);

  const course = getCourseById(courseId);
  if (!course) {
    throw data("Course not found.", { status: 404, headers: privateHeaders });
  }

  const searchParams = new URL(request.url).searchParams;
  const enrollmentDateFilter = parseEnrollmentDateFilter(searchParams);
  const report = {
    course: { id: course.id, title: course.title },
    enrollmentDateFilter,
  };
  if (enrollmentDateFilter.kind === "invalid") {
    return data(
      {
        ...report,
        enrollmentTotal: null,
        courseCompletion: null,
        lessonProgress: null,
        monthlyEnrollments: [],
        monthlyEnrollmentPage: { page: 1, totalPages: 0 },
      },
      { headers: privateHeaders }
    );
  }

  const selection = getCourseEnrollmentSelection(
    course.id,
    enrollmentDateFilter
  );
  const selectedEnrollments = selection.students;
  const courseProgress = getCourseAnalyticsProgress(
    course.id,
    selectedEnrollments
  );
  const { rows, page, totalPages } = getMonthlyEnrollments(
    selection,
    enrollmentDateFilter,
    Number(searchParams.get("monthPage"))
  );

  return data(
    {
      ...report,
      enrollmentTotal: selectedEnrollments.length,
      courseCompletion: getCourseCompletion(
        selectedEnrollments,
        courseProgress
      ),
      lessonProgress: getCourseLessonProgress(courseProgress),
      monthlyEnrollments: rows,
      monthlyEnrollmentPage: { page, totalPages },
    },
    { headers: privateHeaders }
  );
}

export default function InstructorCourseAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const {
    course,
    enrollmentDateFilter,
    enrollmentTotal,
    courseCompletion,
    lessonProgress,
    monthlyEnrollments,
    monthlyEnrollmentPage,
  } = loaderData;
  const { start, end } = enrollmentDateFilter;
  const hasDateRange = enrollmentDateFilter.kind === "range";
  const rosterPath = `/instructor/${course.id}/students`;
  const rosterSearch = hasDateRange
    ? `?${new URLSearchParams({ start, end })}`
    : "";
  const { key: locationKey } = useLocation();
  const [startInput, setStartInput] = useState(start);
  const [endInput, setEndInput] = useState(end);
  const error =
    enrollmentDateFilter.kind === "invalid" ? enrollmentDateFilter.error : null;
  const inputDescription = error
    ? "enrollment-date-format enrollment-date-error"
    : "enrollment-date-format";

  useEffect(() => {
    setStartInput(start);
    setEndInput(end);
  }, [start, end, locationKey]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <Link
        to={{ pathname: rosterPath, search: rosterSearch }}
        className="text-primary underline underline-offset-4"
      >
        {hasDateRange
          ? "View students in this date range"
          : "Back to Student Roster"}
      </Link>
      <h1 className="text-3xl font-bold">Analytics for {course.title}</h1>
      <Form method="get" preventScrollReset>
        <fieldset className="space-y-2">
          <legend className="text-lg font-semibold">
            Enrollment date range
          </legend>
          <p
            id="enrollment-date-format"
            className="text-sm text-muted-foreground"
          >
            Enter dates in YYYY-MM-DD format. Both dates are included in UTC.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label
                htmlFor="enrollment-start"
                className="block text-sm font-medium"
              >
                Start date
              </label>
              <Input
                id="enrollment-start"
                name="start"
                type="text"
                value={startInput}
                onChange={(event) => setStartInput(event.target.value)}
                aria-describedby={inputDescription}
                aria-invalid={error ? true : undefined}
                className="w-40"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="enrollment-end"
                className="block text-sm font-medium"
              >
                End date
              </label>
              <Input
                id="enrollment-end"
                name="end"
                type="text"
                value={endInput}
                onChange={(event) => setEndInput(event.target.value)}
                aria-describedby={inputDescription}
                aria-invalid={error ? true : undefined}
                className="w-40"
              />
            </div>
            <Button type="submit">Apply dates</Button>
            <Button asChild variant="outline">
              <Link
                to={`/instructor/${course.id}/analytics`}
                preventScrollReset
              >
                Clear dates
              </Link>
            </Button>
          </div>
        </fieldset>
      </Form>
      <section aria-labelledby="enrollment-heading" className="space-y-2">
        <h2 id="enrollment-heading" className="text-xl font-semibold">
          Enrollment
        </h2>
        <div role="status" aria-atomic="true" className="space-y-1">
          {enrollmentDateFilter.kind === "invalid" ? (
            <p id="enrollment-date-error" className="text-destructive">
              {enrollmentDateFilter.error}
            </p>
          ) : (
            <>
              <p className="font-medium">
                {formatEnrollmentDateFilter(enrollmentDateFilter)}
              </p>
              <p className="text-muted-foreground">
                {enrollmentTotal === 0
                  ? enrollmentDateFilter.kind === "range"
                    ? "No enrollments in this date range"
                    : "No students are enrolled in this course yet."
                  : `${enrollmentTotal} ${enrollmentTotal === 1 ? "student" : "students"} enrolled`}
              </p>
            </>
          )}
        </div>
        <MonthlyEnrollmentTable
          monthlyEnrollments={monthlyEnrollments}
          {...monthlyEnrollmentPage}
          dateSearch={rosterSearch}
        />
      </section>
      {courseCompletion && (
        <CourseCompletionSummary completion={courseCompletion} />
      )}
      {lessonProgress && (
        <CourseLessonProgress
          rows={lessonProgress}
          hasEnrollments={enrollmentTotal !== 0}
        />
      )}
    </div>
  );
}
