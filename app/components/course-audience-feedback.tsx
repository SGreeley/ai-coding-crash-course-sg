import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Dialog } from "radix-ui";
import { useFetcher, useRevalidator } from "react-router";
import { CourseFeedbackRole } from "~/components/course-feedback-role";
import { RatingCommentMarkdown } from "~/components/rating-comment-markdown";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import {
  countRatingComment,
  COURSE_FEEDBACK_AUDIENCES,
  COURSE_FEEDBACK_AUDIENCE_LABELS,
  MAX_RATING_COMMENT_LENGTH,
  type CourseFeedbackAudience,
} from "~/lib/course-feedback";
import type { action as courseAction } from "~/routes/courses.$slug";
import type { getCourseAudienceThreads } from "~/services/courseAudienceFeedbackService";

type CourseAudienceThread = ReturnType<typeof getCourseAudienceThreads>[number];

type ComposerProps = {
  title: string;
  actionPath: string;
  instructorId: number;
  instructorName: string;
  canParticipate: boolean;
  thread?: Pick<CourseAudienceThread, "id" | "audience" | "authorName">;
};

function audienceDescription(
  audience: CourseFeedbackAudience,
  instructorName: string
) {
  switch (audience) {
    case "site":
      return "Anyone signed in can read this comment.";
    case "enrolled":
      return "Enrolled students, the assigned instructor, and site admins can read this comment.";
    case "instructor":
      return `Only you and ${instructorName}, the assigned instructor, can read this comment while they teach this course.`;
    case "admins":
      return "Only you and site admins can read this comment. The instructor cannot read it through their instructor account.";
  }
}

export function CourseAudienceComposer(props: ComposerProps) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const statusId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const label = props.thread
    ? "Reply to comment"
    : props.canParticipate
      ? "Write a comment"
      : "Contact site admins";

  return (
    <div className="space-y-2">
      <Dialog.Root
        open={open}
        onOpenChange={(next) => {
          if (next) setStatus("");
          setOpen(next);
        }}
      >
        <Dialog.Trigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            size={props.thread ? "sm" : "default"}
            aria-describedby={status ? statusId : undefined}
          >
            {label}
            {props.thread && (
              <span className="sr-only"> by {props.thread.authorName}</span>
            )}
          </Button>
        </Dialog.Trigger>
        {open && (
          <ComposerDialog
            {...props}
            onSaved={(message) => {
              setStatus(message);
              setOpen(false);
            }}
            restoreFocus={() => trigger.current?.focus()}
          />
        )}
      </Dialog.Root>
      <p id={statusId} className="text-sm empty:m-0">
        {status}
      </p>
    </div>
  );
}

function ComposerDialog({
  title,
  actionPath,
  instructorId,
  instructorName,
  canParticipate,
  thread,
  onSaved,
  restoreFocus,
}: ComposerProps & {
  onSaved: (message: string) => void;
  restoreFocus: () => void;
}) {
  const fetcher = useFetcher<typeof courseAction>();
  const revalidator = useRevalidator();
  const [body, setBody] = useState("");
  const [selection, setSelection] = useState<CourseFeedbackAudience | null>(
    thread?.audience ?? null
  );
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [reviewedRecipientId, setReviewedRecipientId] = useState(instructorId);
  const heading = useRef<HTMLHeadingElement>(null);
  const submitting = useRef(false);
  const id = useId();
  const length = countRatingComment(body);
  const tooLong = length > MAX_RATING_COMMENT_LENGTH;
  const busy = fetcher.state !== "idle";
  const refreshing = revalidator.state !== "idle";
  const audienceChoices = canParticipate
    ? COURSE_FEEDBACK_AUDIENCES
    : (["admins"] as const);

  useLayoutEffect(() => {
    heading.current?.focus();
  }, [review]);

  useEffect(() => {
    if (!submitting.current || busy || !fetcher.data) return;
    submitting.current = false;
    if ("message" in fetcher.data && fetcher.data.message) {
      onSaved(fetcher.data.message);
    } else if ("error" in fetcher.data && fetcher.data.error) {
      setError(fetcher.data.error);
      setConflict("conflict" in fetcher.data && !!fetcher.data.conflict);
    }
  }, [busy, fetcher.data, onSaved]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || busy || refreshing) return;
    if (!body.trim() || tooLong || !selection) {
      setError(
        !body.trim()
          ? "Write a comment before reviewing it."
          : tooLong
            ? "Shorten your comment to 5,000 characters."
            : "Select who can read your comment."
      );
      return;
    }
    if (!review) {
      setReviewedRecipientId(instructorId);
      setError("");
      setReview(true);
      return;
    }
    if (conflict) return;
    const form = new FormData();
    form.set("intent", "course-comment");
    form.set("body", body);
    form.set("audience", selection);
    if (thread) form.set("parentId", thread.id);
    if (selection === "instructor")
      form.set("recipientId", String(reviewedRecipientId));
    submitting.current = true;
    setError("");
    void fetcher.submit(form, { method: "post", action: actionPath });
  }

  async function refreshInstructor() {
    await revalidator.revalidate();
    setError("");
    setConflict(false);
    setReview(false);
  }

  const titlePrefix = review
    ? "Review your comment"
    : thread
      ? "Reply to comment"
      : "Write a comment";

  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
      <Dialog.Content
        aria-modal="true"
        className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border bg-background p-6 text-foreground shadow-lg"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          heading.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
        onEscapeKeyDown={(event) => {
          if (submitting.current) event.preventDefault();
        }}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <Dialog.Title
          ref={heading}
          tabIndex={-1}
          className="text-xl font-semibold"
        >
          {titlePrefix} — {title}
        </Dialog.Title>
        <Dialog.Description className="mt-2 mb-5 text-sm text-muted-foreground">
          {review
            ? "Check your comment and its audience before sending it."
            : thread
              ? "Your reply is visible to the same audience as the original comment."
              : "Choose who can read your comment. Your name and role appear with it."}
        </Dialog.Description>
        <form className="space-y-4" onSubmit={submit} noValidate>
          {review && selection ? (
            <div className="space-y-3">
              <p className="font-medium">
                Audience: {COURSE_FEEDBACK_AUDIENCE_LABELS[selection]}
              </p>
              <p>{audienceDescription(selection, instructorName)}</p>
              <div className="rounded-md border p-3">
                <RatingCommentMarkdown body={body} />
              </div>
            </div>
          ) : (
            <>
              {thread ? (
                <p className="rounded-md border p-3 text-sm">
                  {COURSE_FEEDBACK_AUDIENCE_LABELS[thread.audience]}.{" "}
                  {audienceDescription(thread.audience, instructorName)}
                </p>
              ) : (
                <fieldset className="space-y-2">
                  <legend className="font-medium">
                    Who can read your comment?
                  </legend>
                  {!canParticipate && (
                    <p className="text-sm text-muted-foreground">
                      You can contact site admins about this course without
                      enrolling.
                    </p>
                  )}
                  {audienceChoices.map((audience, index) => (
                    <label
                      key={audience}
                      className="flex min-h-8 items-center gap-2"
                    >
                      <input
                        type="radio"
                        name="comment-audience"
                        value={audience}
                        checked={selection === audience}
                        tabIndex={
                          selection === audience || (!selection && index === 0)
                            ? 0
                            : -1
                        }
                        onChange={() => {
                          setSelection(audience);
                          setError("");
                        }}
                        className="size-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2"
                        required
                      />
                      {COURSE_FEEDBACK_AUDIENCE_LABELS[audience]}
                    </label>
                  ))}
                  {selection && (
                    <p className="text-sm text-muted-foreground">
                      {audienceDescription(selection, instructorName)}
                    </p>
                  )}
                </fieldset>
              )}
              <div className="space-y-2">
                <label htmlFor={id} className="font-medium">
                  {thread ? "Reply" : "Comment"} for {title}
                </label>
                <Textarea
                  id={id}
                  rows={5}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  aria-describedby={`${id}-help`}
                  aria-invalid={tooLong || undefined}
                  required
                />
                <p id={`${id}-help`} className="text-sm text-muted-foreground">
                  Markdown is supported. {length.toLocaleString("en-US")} of
                  5,000 characters.
                  {tooLong && " Shorten your comment to 5,000 characters."}
                </p>
              </div>
            </>
          )}
          <p role="alert" className="text-sm text-destructive empty:m-0">
            {error}
          </p>
          <div className="flex flex-wrap gap-2">
            {review && (
              <Button
                type="button"
                variant="outline"
                disabled={busy || refreshing}
                onClick={() => {
                  if (conflict) void refreshInstructor();
                  else {
                    setError("");
                    setReview(false);
                  }
                }}
              >
                {conflict ? "Refresh recipient and edit" : "Back to editing"}
              </Button>
            )}
            <Button type="submit" disabled={busy || conflict || refreshing}>
              {busy ? "Sending…" : review ? "Send comment" : "Review comment"}
            </Button>
            <Dialog.Close asChild>
              <Button type="button" variant="ghost" disabled={busy}>
                Cancel
              </Button>
            </Dialog.Close>
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  );
}

type ThreadsProps = Omit<ComposerProps, "thread"> & {
  threads: CourseAudienceThread[];
  canPost: boolean;
  canModerate: boolean;
  renderHide: (id: string, name: string) => ReactNode;
};

export function CourseAudienceThreads({
  threads,
  canPost,
  canModerate,
  renderHide,
  ...composerProps
}: ThreadsProps) {
  if (!threads.length) return null;
  return (
    <div className="space-y-3">
      <h3 className="font-semibold">Course discussion</h3>
      <ul className="space-y-3">
        {threads.map((thread) => (
          <li key={thread.id} className="space-y-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {thread.authorName}{" "}
                  <CourseFeedbackRole role={thread.authorRole} />
                </p>
                <p className="text-sm text-muted-foreground">
                  {COURSE_FEEDBACK_AUDIENCE_LABELS[thread.audience]}
                </p>
              </div>
              {canModerate && renderHide(thread.id, thread.authorName)}
            </div>
            <RatingCommentMarkdown body={thread.body} />
            {!!thread.replies.length && (
              <ul aria-label="Replies" className="space-y-3 border-l pl-4">
                {thread.replies.map((reply) => (
                  <li key={reply.id} className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {reply.authorName}{" "}
                        <CourseFeedbackRole role={reply.authorRole} />
                      </p>
                      {canModerate && renderHide(reply.id, reply.authorName)}
                    </div>
                    <RatingCommentMarkdown body={reply.body} />
                  </li>
                ))}
              </ul>
            )}
            {canPost && (canModerate || thread.audience === "enrolled") && (
              <CourseAudienceComposer {...composerProps} thread={thread} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
