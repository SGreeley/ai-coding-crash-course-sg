import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Dialog } from "radix-ui";
import { useFetcher } from "react-router";
import { RatingCommentMarkdown } from "~/components/rating-comment-markdown";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import {
  countRatingComment,
  MAX_RATING_COMMENT_LENGTH,
  normalizeRatingComment,
} from "~/lib/course-feedback";
import type { loader as editorLoader } from "~/routes/api.course-rating-editor";
import type { action as saveFeedbackAction } from "~/routes/courses.$slug";
import type { getOwnCourseFeedback } from "~/services/courseRatingService";

const ratings = [1, 2, 3, 4, 5];

type SavedFeedback = ReturnType<typeof getOwnCourseFeedback>;
type CommentAction = "save" | "remove";
type Field = "rating" | "publicComment" | "privateComment";
type Choice = "stars" | "public" | "private" | "attribution";

const operationLabels: Record<Choice, string> = {
  stars: "star rating",
  public: "public comment",
  private: "private comment",
  attribution: "public name preference",
};

type CourseRatingDialogProps = {
  title: string;
  slug: string;
  rating: number | null;
};

export function CourseRatingDialog(props: CourseRatingDialogProps) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const statusId = useId();

  return (
    <div className="mt-4">
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild>
          <Button
            ref={trigger}
            type="button"
            aria-describedby={status ? statusId : undefined}
            onClick={() => setStatus("")}
          >
            {props.rating === null ? "Rate this course" : "Edit your rating"}
          </Button>
        </Dialog.Trigger>
        {open && (
          <RatingDialogContent
            {...props}
            restoreFocus={() => trigger.current?.focus()}
            onSaved={(saved) => {
              const choices = new Intl.ListFormat("en").format(
                saved.map((operation) => operationLabels[operation])
              );
              // Describe the opener before focus returns so the save is spoken.
              setStatus(
                choices
                  ? `Saved changes to your ${choices} for ${props.title}.`
                  : `Your feedback for ${props.title} is up to date.`
              );
              setOpen(false);
            }}
          />
        )}
      </Dialog.Root>
      <p id={statusId} className="mt-2 text-sm empty:m-0">
        {status}
      </p>
    </div>
  );
}

function RatingDialogContent({
  title,
  slug,
  rating,
  restoreFocus,
  onSaved,
}: CourseRatingDialogProps & {
  restoreFocus: () => void;
  onSaved: (saved: Choice[]) => void;
}) {
  const editor = useFetcher<typeof editorLoader>();
  const load = editor.load;
  const courseUrl = `/courses/${encodeURIComponent(slug)}`;
  const editorUrl = `${courseUrl}/rating-editor`;
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState<"edit" | "review">("edit");
  const [submitting, setSubmitting] = useState(false);
  const editorData = editor.data;
  const titlePrefix =
    step === "review"
      ? "Confirm your rating and feedback"
      : rating === null
        ? "Rate this course"
        : "Edit your rating";

  useEffect(() => {
    void load(editorUrl);
  }, [editorUrl, load]);

  useLayoutEffect(() => {
    heading.current?.focus();
  }, [step]);

  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
      <Dialog.Content
        aria-modal="true"
        className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border bg-background p-6 text-foreground shadow-lg"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          heading.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
        onEscapeKeyDown={(event) => {
          if (submitting) event.preventDefault();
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
          {step === "edit"
            ? "Leave a star rating and, if you wish, public or private feedback."
            : "Select each change you want to save. You can return to editing before posting."}
        </Dialog.Description>
        {editorData && "feedback" in editorData && editorData.feedback ? (
          <FeedbackFields
            title={title}
            courseUrl={courseUrl}
            recipient={editorData.instructorName}
            instructorId={editorData.instructorId}
            refreshRecipient={() => load(editorUrl)}
            initial={editorData.feedback}
            canRate={editorData.canRate}
            step={step}
            setStep={setStep}
            setSubmitting={setSubmitting}
            onSaved={onSaved}
          />
        ) : (
          <div className="space-y-4">
            {editorData && "error" in editorData ? (
              <p role="alert" className="text-destructive">
                {editorData.error}
              </p>
            ) : (
              <p role="status">Loading your feedback.</p>
            )}
            <Dialog.Close asChild>
              <Button variant="outline" type="button">
                Cancel
              </Button>
            </Dialog.Close>
          </div>
        )}
      </Dialog.Content>
    </Dialog.Portal>
  );
}

type FieldError = { message: string; field?: Field; conflict?: boolean };

function FeedbackFields({
  title,
  courseUrl,
  recipient,
  instructorId,
  refreshRecipient,
  initial,
  canRate,
  step,
  setStep,
  setSubmitting,
  onSaved,
}: {
  title: string;
  courseUrl: string;
  recipient: string;
  instructorId: number;
  refreshRecipient: () => Promise<void>;
  initial: SavedFeedback;
  canRate: boolean;
  step: "edit" | "review";
  setStep: (step: "edit" | "review") => void;
  setSubmitting: (value: boolean) => void;
  onSaved: (saved: Choice[]) => void;
}) {
  const [rating, setRating] = useState(initial.rating);
  const [publicDraft, setPublicDraft] = useState(
    initial.publicEntry?.body ?? ""
  );
  const [privateDraft, setPrivateDraft] = useState(
    initial.privateComment?.body ?? ""
  );
  const [removePublic, setRemovePublic] = useState(false);
  const [removePrivate, setRemovePrivate] = useState(false);
  const [showName, setShowName] = useState(
    initial.publicEntry?.showName ?? false
  );
  const [confirmed, setConfirmed] = useState<Partial<Record<Choice, boolean>>>(
    {}
  );
  const [error, setError] = useState<FieldError>();
  const [refreshing, setRefreshing] = useState(false);
  const [reviewRecipient, setReviewRecipient] = useState({
    name: recipient,
    id: instructorId,
  });
  const save = useFetcher<typeof saveFeedbackAction>();
  const submitting = useRef(false);
  const saving = save.state !== "idle";
  const publicBody = normalizeRatingComment(publicDraft);
  const privateBody = normalizeRatingComment(privateDraft);
  const previousPublic = initial.publicEntry?.body ?? null;
  const previousPrivate = initial.privateComment?.body ?? null;
  const newRecipient =
    initial.privateComment != null &&
    initial.privateComment.instructorId !== instructorId;
  const canConfirmStars =
    canRate &&
    rating !== null &&
    (rating !== initial.rating || !initial.publicEntry);
  const publicAction: CommentAction | undefined = removePublic
    ? "remove"
    : canRate && publicBody.trim() && publicBody !== previousPublic
      ? "save"
      : undefined;
  const privateAction: CommentAction | undefined = removePrivate
    ? "remove"
    : canRate &&
        privateBody.trim() &&
        (privateBody !== previousPrivate || newRecipient)
      ? "save"
      : undefined;
  const attributionChange =
    canRate && showName !== (initial.publicEntry?.showName ?? false);
  const confirmedStars = canConfirmStars && confirmed.stars;
  const confirmedPublic =
    publicAction &&
    confirmed.public &&
    (publicAction !== "save" ||
      countRatingComment(publicBody) <= MAX_RATING_COMMENT_LENGTH);
  const confirmedPrivate =
    privateAction &&
    confirmed.private &&
    (privateAction !== "save" ||
      countRatingComment(privateBody) <= MAX_RATING_COMMENT_LENGTH);
  const canConfirmAttribution =
    attributionChange &&
    Boolean(
      initial.publicEntry ||
      confirmedStars ||
      (confirmedPublic && publicAction === "save")
    );
  const confirmedAttribution = canConfirmAttribution && confirmed.attribution;
  const publicScore = Boolean(
    initial.publicEntry ||
    confirmedStars ||
    (confirmedPublic && publicAction === "save")
  );
  const effectiveName = confirmedAttribution
    ? showName
    : initial.publicEntry?.showName;

  useEffect(() => {
    if (!submitting.current || saving || !save.data) return;
    submitting.current = false;
    setSubmitting(false);
    if ("error" in save.data && save.data.error) {
      setError({
        message: save.data.error,
        field: "field" in save.data ? save.data.field : undefined,
        conflict: "conflict" in save.data && save.data.conflict,
      });
    } else if ("saved" in save.data && save.data.saved) {
      onSaved(save.data.saved);
    }
  }, [saving, save.data, setSubmitting, onSaved]);

  function reviewChanges(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !canConfirmStars &&
      !publicAction &&
      !privateAction &&
      !attributionChange
    ) {
      setError({
        message:
          "Make a change before reviewing your feedback. A blank field leaves any saved comment in place.",
      });
      return;
    }

    setError(undefined);
    setConfirmed({});
    setReviewRecipient({ name: recipient, id: instructorId });
    setStep("review");
  }

  function select(choice: Choice, checked: boolean) {
    setError((current) => (current?.conflict ? current : undefined));
    setConfirmed((old) => {
      const next = { ...old, [choice]: checked };
      if (
        !initial.publicEntry &&
        !next.stars &&
        !(next.public && publicAction === "save")
      ) {
        next.attribution = false;
      }
      return next;
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      submitting.current ||
      refreshing ||
      (error?.conflict && confirmedPrivate)
    )
      return;
    if (initial.rating === null && !confirmedStars) {
      setError({
        message: "Confirm your star rating before submitting feedback.",
        field: "rating",
      });
      return;
    }
    if (
      !confirmedStars &&
      !confirmedPublic &&
      !confirmedPrivate &&
      !confirmedAttribution
    ) {
      setError({ message: "Select at least one change to save." });
      return;
    }

    const formData = new FormData();
    if (confirmedStars) formData.set("rating", String(rating));
    if (confirmedPublic && publicAction) {
      formData.set("publicAction", publicAction);
      if (publicAction === "save") formData.set("publicComment", publicBody);
    }
    if (confirmedPrivate && privateAction) {
      formData.set("privateAction", privateAction);
      if (privateAction === "save") {
        formData.set("privateComment", privateBody);
        formData.set("recipientId", String(reviewRecipient.id));
      }
    }
    if (confirmedAttribution) formData.set("showName", String(showName));

    submitting.current = true;
    setSubmitting(true);
    setError(undefined);
    void save.submit(formData, { action: courseUrl, method: "post" });
  }

  if (step === "edit") {
    return (
      <form className="space-y-5" onSubmit={reviewChanges}>
        {!canRate && (
          <p>
            You can no longer post feedback for this course. You can still
            remove a comment you saved.
          </p>
        )}
        <fieldset disabled={!canRate} aria-describedby="rating-help">
          <legend className="font-semibold">How would you rate {title}?</legend>
          <p id="rating-help" className="mt-1 text-sm text-muted-foreground">
            Choose 1 to 5 stars. Stars are required for your first rating.
          </p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            {ratings.map((choice) => (
              <label
                key={choice}
                className="inline-flex min-h-8 items-center gap-2"
              >
                <input
                  type="radio"
                  name="stars"
                  checked={rating === choice}
                  tabIndex={(rating ?? ratings[0]) === choice ? 0 : -1}
                  required={initial.rating === null}
                  aria-invalid={error?.field === "rating" || undefined}
                  onChange={() => setRating(choice)}
                  className="size-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2"
                />
                {choice} {choice === 1 ? "star" : "stars"}
              </label>
            ))}
          </div>
        </fieldset>
        <CommentField
          id="public"
          label={`Leave a public comment on ${title}`}
          help="Anyone who can view this course can read the public comment. Markdown is supported."
          value={publicDraft}
          setValue={setPublicDraft}
          canRate={canRate}
          invalid={error?.field === "publicComment"}
          hasSavedBody={previousPublic !== null}
          remove={removePublic}
          setRemove={setRemovePublic}
        />
        <CommentField
          id="private"
          label={`Leave a private comment for the instructor of ${title}`}
          help={`A comment you send can be read by you and ${recipient} while they are assigned to the course. The instructor will see your name. Markdown is supported.`}
          value={privateDraft}
          setValue={setPrivateDraft}
          canRate={canRate}
          invalid={error?.field === "privateComment"}
          hasSavedBody={previousPrivate !== null}
          remove={removePrivate}
          setRemove={setRemovePrivate}
        />
        {newRecipient && (
          <p className="text-sm">
            This comment was sent to a previous instructor. Confirm sending it
            separately if you want {recipient} to receive it.
          </p>
        )}
        {canRate && (
          <ChoiceCheckbox checked={showName} onChange={setShowName}>
            Show my name on public feedback for {title}
          </ChoiceCheckbox>
        )}
        <p role="alert" className="text-sm text-destructive empty:m-0">
          {error?.message}
        </p>
        <DialogButtons submitLabel="Review changes" />
      </form>
    );
  }

  return (
    <form className="space-y-5" onSubmit={submit}>
      <section aria-labelledby="review-stars-heading" className="space-y-2">
        <h3 id="review-stars-heading" className="font-semibold">
          Star rating for {title}
        </h3>
        <p>{rating} out of 5 stars</p>
        {canConfirmStars && (
          <ChoiceCheckbox
            checked={Boolean(confirmed.stars)}
            onChange={(checked) => select("stars", checked)}
          >
            {initial.rating === null
              ? "Confirm my star rating (required)"
              : rating !== initial.rating
                ? `Confirm changing my rating from ${initial.rating} to ${rating} stars`
                : "Confirm publishing my saved star rating"}
          </ChoiceCheckbox>
        )}
      </section>
      <ReviewComment
        kind="public"
        title={title}
        action={publicAction}
        body={publicAction === "save" ? publicBody : previousPublic}
        checked={Boolean(confirmed.public)}
        onChange={(checked) => select("public", checked)}
      />
      <ReviewComment
        kind="private"
        title={title}
        recipient={reviewRecipient.name}
        action={privateAction}
        body={privateAction === "save" ? privateBody : previousPrivate}
        checked={Boolean(confirmed.private)}
        onChange={(checked) => select("private", checked)}
      />
      <section
        aria-labelledby="review-attribution-heading"
        className="space-y-2"
      >
        <h3 id="review-attribution-heading" className="font-semibold">
          Public attribution for {title}
        </h3>
        {publicScore && (
          <p>
            Your score for {title} is part of public feedback even when it has
            no public comment. Entries hidden by an admin stay hidden.
          </p>
        )}
        <p>
          {publicScore
            ? effectiveName
              ? "Public attribution: your name."
              : "Public attribution: Anonymous enrolled student."
            : "Your rating contributes to the average. It has no individual public entry with these choices."}
        </p>
        {canConfirmAttribution ? (
          <ChoiceCheckbox
            checked={Boolean(confirmed.attribution)}
            onChange={(checked) => select("attribution", checked)}
          >
            {showName
              ? "Confirm showing my name on the public entry"
              : "Confirm making the public entry anonymous"}
          </ChoiceCheckbox>
        ) : (
          attributionChange && (
            <p className="text-sm">
              Confirm the stars or a public comment to apply a public name
              choice.
            </p>
          )
        )}
      </section>
      <p role="status" className="text-sm empty:m-0">
        {saving ? `Saving feedback for ${title}.` : ""}
      </p>
      <p role="alert" className="text-sm text-destructive empty:m-0">
        {error?.message}
      </p>
      {error?.conflict && (
        <Button
          type="button"
          variant="outline"
          aria-disabled={refreshing || undefined}
          onClick={async () => {
            if (refreshing) return;
            setRefreshing(true);
            await refreshRecipient();
            setRefreshing(false);
            setError(undefined);
            setConfirmed({});
            setStep("edit");
          }}
        >
          {refreshing
            ? "Checking the instructor…"
            : "Get current instructor and return to editing"}
        </Button>
      )}
      <DialogButtons
        submitLabel="Submit selected changes"
        saving={saving || refreshing}
        onBack={() => setStep("edit")}
      />
    </form>
  );
}

function CommentField({
  id,
  label,
  help,
  value,
  setValue,
  invalid,
  canRate,
  hasSavedBody,
  remove,
  setRemove,
}: {
  id: "public" | "private";
  label: string;
  help: string;
  value: string;
  setValue: (value: string) => void;
  invalid: boolean;
  canRate: boolean;
  hasSavedBody: boolean;
  remove: boolean;
  setRemove: (value: boolean) => void;
}) {
  const count = countRatingComment(value);
  const overLimit = count > MAX_RATING_COMMENT_LENGTH;
  return (
    <div className="space-y-2">
      <label htmlFor={`${id}-rating-comment`} className="block font-semibold">
        {label} (optional)
      </label>
      <p id={`${id}-comment-help`} className="text-sm text-muted-foreground">
        {help} Leave blank to keep any saved comment.
      </p>
      <Textarea
        id={`${id}-rating-comment`}
        rows={5}
        className="min-h-28 max-h-64 overflow-y-auto"
        value={value}
        readOnly={!canRate || remove}
        onChange={(event) => setValue(event.target.value)}
        aria-describedby={`${id}-comment-help ${id}-comment-count`}
        aria-invalid={invalid || (overLimit && !remove) || undefined}
      />
      <p
        id={`${id}-comment-count`}
        className={
          overLimit
            ? "text-sm text-destructive"
            : "text-sm text-muted-foreground"
        }
      >
        {count.toLocaleString("en")} of{" "}
        {MAX_RATING_COMMENT_LENGTH.toLocaleString("en")} characters
      </p>
      {hasSavedBody && (
        <ChoiceCheckbox checked={remove} onChange={setRemove}>
          Remove my saved {id} comment
        </ChoiceCheckbox>
      )}
    </div>
  );
}

function ReviewComment({
  kind,
  title,
  recipient,
  body,
  action,
  checked,
  onChange,
}: {
  kind: "public" | "private";
  title: string;
  recipient?: string;
  body: string | null;
  action: CommentAction | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const heading = `review-${kind}-comment-heading`;
  const overLimit =
    action === "save" &&
    body !== null &&
    countRatingComment(body) > MAX_RATING_COMMENT_LENGTH;
  return (
    <section aria-labelledby={heading} className="space-y-2">
      <h3 id={heading} className="font-semibold">
        {kind === "public" ? "Public" : "Private"} comment for {title}
      </h3>
      {action === "save" && recipient && (
        <p>This comment will go to {recipient}.</p>
      )}
      {body && !overLimit && (
        <div className="rounded-md border bg-muted/30 p-3 text-sm">
          <RatingCommentMarkdown body={body} />
        </div>
      )}
      {action === "remove" && (
        <p className="text-sm">
          Removing this comment withdraws it from future views.
        </p>
      )}
      {overLimit ? (
        <p className="text-destructive">
          Your {kind} comment exceeds 5,000 characters. Go back to shorten it or
          submit your other changes.
        </p>
      ) : action ? (
        <ChoiceCheckbox checked={checked} onChange={onChange}>
          {action === "remove"
            ? `Confirm removing my ${kind} comment`
            : kind === "public"
              ? "Confirm posting my public comment"
              : `Confirm sending my private comment to ${recipient}`}
        </ChoiceCheckbox>
      ) : (
        <p className="text-sm text-muted-foreground">
          {body
            ? `Keep the saved ${kind} comment.`
            : `No ${kind} comment to post.`}
        </p>
      )}
    </section>
  );
}

function ChoiceCheckbox({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-8 items-start gap-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      <span>{children}</span>
    </label>
  );
}

function DialogButtons({
  submitLabel,
  saving,
  onBack,
}: {
  submitLabel: string;
  saving?: boolean;
  onBack?: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" aria-disabled={saving || undefined}>
        {submitLabel}
      </Button>
      {onBack && (
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={onBack}
        >
          Back to editing
        </Button>
      )}
      <Dialog.Close asChild>
        <Button type="button" variant="outline" disabled={saving}>
          Cancel
        </Button>
      </Dialog.Close>
    </div>
  );
}
