export const MAX_RATING_COMMENT_LENGTH = 5000;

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

  if (operations.privateComment?.action === "save") {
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
        field: "privateComment",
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
