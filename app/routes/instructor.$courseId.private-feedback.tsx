import { data, Link } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/instructor.$courseId.private-feedback";
import { RatingCommentMarkdown } from "~/components/rating-comment-markdown";
import { CourseFeedbackRole } from "~/components/course-feedback-role";
import { UserRole } from "~/db/schema";
import { getCurrentUserId } from "~/lib/session";
import { parseParams } from "~/lib/validation";
import { getInstructorCourseFeedback } from "~/services/courseRatingService";
import { getCourseById } from "~/services/courseService";

const courseParams = z.object({ courseId: z.coerce.number().int().positive() });
const privateHeaders = { "Cache-Control": "private, no-store" };
const formatSentDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeZone: "UTC",
});

export function headers() {
  return privateHeaders;
}

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.title;
  return [
    {
      title: title
        ? `Private feedback for ${title} — Cadence`
        : "Private feedback — Cadence",
    },
  ];
}

export async function loader({ params, request }: Route.LoaderArgs) {
  const userId = await getCurrentUserId(request);
  if (userId === null) {
    throw data("Sign in as the course instructor to read private feedback.", {
      status: 401,
      headers: privateHeaders,
    });
  }

  const { courseId } = parseParams(params, courseParams);
  const feedback = getInstructorCourseFeedback(courseId, userId);
  if (!feedback) {
    if (!getCourseById(courseId)) {
      throw data("Course not found.", { status: 404, headers: privateHeaders });
    }
    throw data(
      "Only the assigned course instructor can read this private feedback.",
      {
        status: 403,
        headers: privateHeaders,
      }
    );
  }

  return data({ courseId, ...feedback }, { headers: privateHeaders });
}

export default function InstructorPrivateFeedback({
  loaderData,
}: Route.ComponentProps) {
  const { courseId, title, comments } = loaderData;

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6 lg:p-8">
      <Link
        to={`/instructor/${courseId}`}
        className="text-primary underline underline-offset-4"
      >
        Back to the course editor for {title}
      </Link>
      <h1 className="text-3xl font-bold">Private feedback for {title}</h1>
      {comments.length ? (
        <ul className="space-y-4">
          {comments.map(({ id, authorName, body, sentAt }) => (
            <li key={id} className="space-y-3 rounded-lg border p-4">
              <h2 className="text-lg font-semibold">
                {authorName} on {title}
              </h2>
              <CourseFeedbackRole role={UserRole.Student} />
              <p className="text-sm text-muted-foreground">
                Sent{" "}
                <time dateTime={new Date(sentAt).toISOString()}>
                  {formatSentDate.format(sentAt)}
                </time>
              </p>
              <RatingCommentMarkdown body={body} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">
          No student has sent you private feedback for this course.
        </p>
      )}
    </div>
  );
}
