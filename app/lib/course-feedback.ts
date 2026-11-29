export const MAX_RATING_COMMENT_LENGTH = 5000;

export const COURSE_FEEDBACK_AUDIENCES = [
  "site",
  "enrolled",
  "instructor",
  "admins",
] as const;
export type CourseFeedbackAudience = (typeof COURSE_FEEDBACK_AUDIENCES)[number];

export const COURSE_FEEDBACK_AUDIENCE_LABELS: Record<
  CourseFeedbackAudience,
  string
> = {
  site: "Anyone signed in",
  enrolled: "People enrolled in this course",
  instructor: "Only the instructor",
  admins: "Only site admins",
};

export function isCourseFeedbackAudience(
  value: unknown
): value is CourseFeedbackAudience {
  return COURSE_FEEDBACK_AUDIENCES.some((audience) => audience === value);
}

export function normalizeRatingComment(body: string) {
  return body.replace(/\r\n?/g, "\n");
}

export function countRatingComment(body: string) {
  return Array.from(normalizeRatingComment(body)).length;
}

type CommentOperation = { action: "save"; body: string } | { action: "remove" };

export type CourseFeedbackOperations = {
  rating?: number;
  publicComment?: CommentOperation;
  privateComment?: CommentOperation;
  recipientId?: number;
  showName?: boolean;
  commentAudience?: CourseFeedbackAudience;
};

export type CourseFeedbackFailure = {
  ok: false;
  status: 400 | 403 | 409;
  error: string;
  field?: "rating" | "publicComment" | "privateComment";
};

export function parseCourseFeedback(
  formData: FormData
): { ok: true; operations: CourseFeedbackOperations } | CourseFeedbackFailure {
  for (const field of [
    "rating",
    "publicAction",
    "privateAction",
    "publicComment",
    "privateComment",
    "recipientId",
    "showName",
    "commentAudience",
  ]) {
    if (formData.getAll(field).length > 1) {
      return {
        ok: false,
        status: 400,
        error: "Submit each feedback choice once.",
      };
    }
  }
  const operations: CourseFeedbackOperations = {};
  const rating = formData.get("rating");
  if (rating !== null) {
    if (typeof rating !== "string" || !/^[1-5]$/.test(rating)) {
      return {
        ok: false,
        status: 400,
        error: "Choose 1 to 5 stars.",
        field: "rating",
      };
    }
    operations.rating = Number(rating);
  }

  for (const [actionName, field] of [
    ["publicAction", "publicComment"],
    ["privateAction", "privateComment"],
  ] as const) {
    const action = formData.get(actionName);
    if (action === null) continue;
    if (action === "remove") {
      operations[field] = { action };
      continue;
    }
    const body = formData.get(field);
    if (action !== "save" || typeof body !== "string") {
      return {
        ok: false,
        status: 400,
        error: "Invalid comment operation.",
        field,
      };
    }
    if (countRatingComment(body) > MAX_RATING_COMMENT_LENGTH) {
      return {
        ok: false,
        status: 400,
        error: "Enter 5,000 characters or fewer.",
        field,
      };
    }
    if (body.trim())
      operations[field] = { action, body: normalizeRatingComment(body) };
  }

  const audience = formData.get("commentAudience");
  if (audience !== null) {
    if (!isCourseFeedbackAudience(audience)) {
      return {
        ok: false,
        status: 400,
        error: "Choose a valid comment audience.",
        field: "publicComment",
      };
    }
    if (operations.publicComment?.action === "save")
      operations.commentAudience = audience;
  }

  if (
    operations.privateComment?.action === "save" ||
    operations.commentAudience === "instructor"
  ) {
    const recipientId = formData.get("recipientId");
    if (
      typeof recipientId !== "string" ||
      !/^[1-9]\d*$/.test(recipientId) ||
      !Number.isSafeInteger(Number(recipientId))
    ) {
      return {
        ok: false,
        status: 400,
        error: "Review the private feedback recipient.",
        field:
          operations.commentAudience === "instructor"
            ? "publicComment"
            : "privateComment",
      };
    }
    operations.recipientId = Number(recipientId);
  }

  const showName = formData.get("showName");
  if (showName !== null) {
    if (showName !== "true" && showName !== "false") {
      return {
        ok: false,
        status: 400,
        error: "Choose a valid public name preference.",
      };
    }
    operations.showName = showName === "true";
  }
  return { ok: true, operations };
}
