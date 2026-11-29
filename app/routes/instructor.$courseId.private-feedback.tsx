import { data, Link } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/instructor.$courseId.private-feedback";
import { CourseFeedbackInboxEntry } from "~/components/course-feedback-inbox-entry";
import { UserRole } from "~/db/schema";
import { getCurrentUserId } from "~/lib/session";
import { parseParams } from "~/lib/validation";
import { getInstructorCourseFeedback } from "~/services/courseRatingService";
import { getInstructorFeedbackInbox } from "~/services/courseAudienceFeedbackService";
import { getCourseById } from "~/services/courseService";

const courseParams = z.object({ courseId: z.coerce.number().int().positive() });
const privateHeaders = { "Cache-Control": "private, no-store" };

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

  const messages = getInstructorFeedbackInbox(courseId, userId);
  if (messages === null) {
    throw data(
      "Only the assigned course instructor can read this private feedback.",
      {
        status: 403,
        headers: privateHeaders,
      }
    );
  }

  return data({ courseId, ...feedback, messages }, { headers: privateHeaders });
}

export default function InstructorPrivateFeedback({
  loaderData,
}: Route.ComponentProps) {
  const { courseId, title, comments, messages } = loaderData;
  const allMessages = [
    ...comments.map((comment) => ({
      ...comment,
      id: `legacy-${comment.id}`,
      authorRole: UserRole.Student,
    })),
    ...messages,
  ].sort((first, second) => second.sentAt - first.sentAt);

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6 lg:p-8">
      <Link
        to={`/instructor/${courseId}`}
        className="text-primary underline underline-offset-4"
      >
        Back to the course editor for {title}
      </Link>
      <h1 className="text-3xl font-bold">Private feedback for {title}</h1>
      {allMessages.length ? (
        <ul className="space-y-4">
          {allMessages.map((message) => (
            <CourseFeedbackInboxEntry
              key={message.id}
              {...message}
              courseTitle={title}
            />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">
          You have no private feedback for this course.
        </p>
      )}
    </div>
  );
}
