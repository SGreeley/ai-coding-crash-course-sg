import { data, Link } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/instructor.$courseId.analytics";
import { requireStaff } from "~/lib/access.server";
import { parseParams } from "~/lib/validation";
import { getCourseById } from "~/services/courseService";
import { getEnrollmentCountForCourse } from "~/services/enrollmentService";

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

  return data(
    {
      course: { id: course.id, title: course.title },
      enrollmentTotal: getEnrollmentCountForCourse(course.id),
    },
    { headers: privateHeaders }
  );
}

export default function InstructorCourseAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const { course, enrollmentTotal } = loaderData;

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <Link
        to={`/instructor/${course.id}/students`}
        className="text-primary underline underline-offset-4"
      >
        Back to Student Roster
      </Link>
      <h1 className="text-3xl font-bold">Analytics for {course.title}</h1>
      <section aria-labelledby="enrollment-heading" className="space-y-2">
        <h2 id="enrollment-heading" className="text-xl font-semibold">
          Enrollment
        </h2>
        <p className="text-muted-foreground">
          {enrollmentTotal === 0
            ? "No students are enrolled in this course yet."
            : `${enrollmentTotal} ${enrollmentTotal === 1 ? "student" : "students"} enrolled`}
        </p>
      </section>
    </div>
  );
}
