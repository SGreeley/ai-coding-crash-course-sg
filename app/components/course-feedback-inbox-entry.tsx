import { CourseFeedbackRole } from "~/components/course-feedback-role";
import { RatingCommentMarkdown } from "~/components/rating-comment-markdown";
import type { UserRole } from "~/db/schema";

const formatSentDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeZone: "UTC",
});

export function CourseFeedbackInboxEntry({
  authorName,
  authorRole,
  courseTitle,
  body,
  sentAt,
  audienceLabel,
}: {
  authorName: string;
  authorRole: UserRole;
  courseTitle: string;
  body: string;
  sentAt: number;
  audienceLabel?: string;
}) {
  return (
    <li className="space-y-3 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">
        {authorName} on {courseTitle}
      </h2>
      <CourseFeedbackRole role={authorRole} />
      {audienceLabel && <p className="text-sm">{audienceLabel}</p>}
      <p className="text-sm text-muted-foreground">
        Sent{" "}
        <time dateTime={new Date(sentAt).toISOString()}>
          {formatSentDate.format(sentAt)}
        </time>
      </p>
      <RatingCommentMarkdown body={body} />
    </li>
  );
}
