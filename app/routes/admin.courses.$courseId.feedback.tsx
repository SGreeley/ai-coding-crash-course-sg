import { useEffect, useId, useRef, useState } from "react";
import { data, Link, useFetcher } from "react-router";
import { AlertDialog } from "radix-ui";
import { z } from "zod";
import type { Route } from "./+types/admin.courses.$courseId.feedback";
import { RatingCommentMarkdown } from "~/components/rating-comment-markdown";
import { CourseFeedbackRole } from "~/components/course-feedback-role";
import { Button } from "~/components/ui/button";
import { UserRole } from "~/db/schema";
import { getCurrentUserId } from "~/lib/session";
import { parseFormData, parseParams } from "~/lib/validation";
import {
  getPublicFeedbackForModeration,
  hidePublicFeedback,
} from "~/services/courseRatingService";
import { getUserById } from "~/services/userService";

const courseParams = z.object({ courseId: z.coerce.number().int().positive() });
const moderationAction = z.object({
  intent: z.literal("hide"),
  entryId: z.string().uuid(),
});
const privateHeaders = { "Cache-Control": "private, no-store" };

export function headers() {
  return privateHeaders;
}

async function getAdminId(request: Request) {
  const userId = await getCurrentUserId(request);
  if (userId === null) {
    throw data("Sign in as an admin to moderate public feedback.", {
      status: 401,
    });
  }
  if (getUserById(userId)?.role !== UserRole.Admin) {
    throw data("Only admins can moderate public feedback.", { status: 403 });
  }
  return userId;
}

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.title;
  return [
    {
      title: title
        ? `Moderate public feedback for ${title} — Cadence`
        : "Moderate public feedback — Cadence",
    },
  ];
}

export async function loader({ params, request }: Route.LoaderArgs) {
  const adminId = await getAdminId(request);
  const { courseId } = parseParams(params, courseParams);
  const feedback = getPublicFeedbackForModeration(courseId, adminId);
  if (!feedback) {
    throw data("Course not found.", { status: 404 });
  }
  return data(feedback, { headers: privateHeaders });
}

export async function action({ params, request }: Route.ActionArgs) {
  const adminId = await getAdminId(request);
  const { courseId } = parseParams(params, courseParams);
  const result = parseFormData(await request.formData(), moderationAction);
  if (!result.success) {
    return data(
      { error: "Choose a valid public entry to hide." },
      { status: 400 }
    );
  }
  if (!hidePublicFeedback(courseId, result.data.entryId, adminId)) {
    return data(
      { error: "This public entry was not found for the course." },
      { status: 404 }
    );
  }
  return { success: true };
}

type ModerationEntry = Route.ComponentProps["loaderData"]["entries"][number];

function PublicFeedbackEntry({
  entry,
  title,
}: {
  entry: ModerationEntry;
  title: string;
}) {
  const fetcher = useFetcher<typeof action>();
  const [open, setOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const statusId = useId();
  const isSaving = fetcher.state !== "idle";
  const saved = !isSaving && fetcher.data && "success" in fetcher.data;
  const error =
    !isSaving && fetcher.data && "error" in fetcher.data
      ? fetcher.data.error
      : null;
  const author = entry.authorName ?? "Anonymous enrolled student";

  useEffect(() => {
    if (saved) setOpen(false);
  }, [saved]);

  return (
    <li className="space-y-3 rounded-lg border p-4">
      <h2
        tabIndex={-1}
        ref={heading}
        aria-describedby={entry.hidden ? statusId : undefined}
        className="text-lg font-semibold"
      >
        {author} on {title}
      </h2>
      <CourseFeedbackRole role={UserRole.Student} />
      <p>{entry.rating} out of 5 stars</p>
      {entry.body && <RatingCommentMarkdown body={entry.body} />}
      <p role="status" id={statusId} className="text-sm text-muted-foreground">
        {entry.hidden &&
          "Hidden from the course overview. The stars still count toward the average."}
      </p>
      <AlertDialog.Root open={open} onOpenChange={setOpen}>
        {!entry.hidden && (
          <AlertDialog.Trigger asChild>
            <Button
              variant="outline"
              aria-label={`Hide public entry from ${author} on ${title}`}
            >
              Hide public entry
            </Button>
          </AlertDialog.Trigger>
        )}
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
          <AlertDialog.Content
            className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-lg border bg-background p-6 shadow-lg"
            onEscapeKeyDown={(event) => {
              if (isSaving) event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              if (entry.hidden || saved) {
                event.preventDefault();
                heading.current?.focus();
              }
            }}
          >
            <AlertDialog.Title className="text-lg font-semibold">
              Hide public entry for {title}?
            </AlertDialog.Title>
            <AlertDialog.Description>
              Hide the {entry.rating}-star entry from {author}. Its stars will
              still count toward the course average.
            </AlertDialog.Description>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <fetcher.Form
              method="post"
              className="flex flex-wrap justify-end gap-2"
              onSubmit={(event) => {
                if (isSaving) event.preventDefault();
              }}
            >
              <input type="hidden" name="intent" value="hide" />
              <input type="hidden" name="entryId" value={entry.id} />
              <AlertDialog.Cancel asChild>
                <Button type="button" variant="outline" disabled={isSaving}>
                  Cancel
                </Button>
              </AlertDialog.Cancel>
              <Button
                type="submit"
                variant="destructive"
                aria-disabled={isSaving}
              >
                {isSaving ? "Hiding public entry…" : "Hide public entry"}
              </Button>
            </fetcher.Form>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </li>
  );
}

export default function AdminCourseFeedback({
  loaderData,
}: Route.ComponentProps) {
  const { title, entries } = loaderData;

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6 lg:p-8">
      <Link
        to="/admin/courses"
        className="text-primary underline underline-offset-4"
      >
        Back to Manage Courses
      </Link>
      <h1 className="text-3xl font-bold">
        Moderate public feedback for {title}
      </h1>
      {entries.length ? (
        <ul className="space-y-4">
          {entries.map((entry) => (
            <PublicFeedbackEntry key={entry.id} entry={entry} title={title} />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">
          There are no public feedback entries for this course.
        </p>
      )}
    </div>
  );
}
