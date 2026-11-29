import { data, Link } from "react-router";
import type { Route } from "./+types/feedback.sent";
import { CourseFeedbackInboxEntry } from "~/components/course-feedback-inbox-entry";
import { COURSE_FEEDBACK_AUDIENCE_LABELS } from "~/lib/course-feedback";
import { getCurrentUserId } from "~/lib/session";
import { getSentCourseFeedback } from "~/services/courseAudienceFeedbackService";

const privateHeaders = { "Cache-Control": "private, no-store" };

export function headers() {
  return privateHeaders;
}

export function meta() {
  return [{ title: "Your sent feedback — Cadence" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await getCurrentUserId(request);
  if (userId === null) {
    throw data("Sign in to view the feedback you sent.", {
      status: 401,
      headers: privateHeaders,
    });
  }
  return data(
    { messages: getSentCourseFeedback(userId) },
    { headers: privateHeaders }
  );
}

export default function SentFeedback({
  loaderData: { messages },
}: Route.ComponentProps) {
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6 lg:p-8">
      <Link to="/courses" className="text-primary underline underline-offset-4">
        Back to Browse Courses
      </Link>
      <h1 className="text-3xl font-bold">Your sent feedback</h1>
      {messages.length ? (
        <ul className="space-y-4">
          {messages.map((message) => (
            <CourseFeedbackInboxEntry
              key={message.id}
              {...message}
              audienceLabel={COURSE_FEEDBACK_AUDIENCE_LABELS[message.audience]}
            />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">You have no sent feedback.</p>
      )}
    </div>
  );
}
