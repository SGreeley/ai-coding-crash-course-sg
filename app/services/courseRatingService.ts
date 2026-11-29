import { randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "~/db";
import {
  courseRatingPrivateComments,
  courseRatingPublications,
  courseRatingReplies,
  courseRatings,
  courses,
  CourseStatus,
  users,
  UserRole,
} from "~/db/schema";
import {
  type CourseFeedbackFailure,
  type CourseFeedbackOperations,
  countRatingComment,
  MAX_RATING_COMMENT_LENGTH,
  normalizeRatingComment,
} from "~/lib/course-feedback";
import { getCourseById } from "~/services/courseService";
import { isUserEnrolled } from "~/services/enrollmentService";
import { getUserById } from "~/services/userService";

type RateableCourse = Pick<
  typeof courses.$inferSelect,
  "id" | "instructorId" | "status"
>;

export function canRateCourse(userId: number, course: RateableCourse) {
  return (
    course.status === CourseStatus.Published &&
    course.instructorId !== userId &&
    getUserById(userId)?.role === UserRole.Student &&
    isUserEnrolled(userId, course.id)
  );
}

export function getCourseFeedbackStaffRole(
  userId: number | null,
  course: RateableCourse
) {
  if (userId === null) return null;
  const role = getUserById(userId)?.role;
  if (role === UserRole.Admin) return role;
  if (role === UserRole.Instructor && course.instructorId === userId)
    return role;
  return null;
}

export function getCourseRatingSummaries(courseIds: number[]) {
  const summaries = courseIds.length
    ? db
        .select({
          courseId: courseRatings.courseId,
          average: sql<number>`avg(${courseRatings.rating})`.mapWith(Number),
          count: count(),
        })
        .from(courseRatings)
        .where(inArray(courseRatings.courseId, courseIds))
        .groupBy(courseRatings.courseId)
        .all()
    : [];

  return new Map(
    summaries.map(({ courseId, average, count }) => [
      courseId,
      { average, count },
    ])
  );
}

export function getUserCourseRating(userId: number, courseId: number) {
  return (
    db
      .select({ rating: courseRatings.rating })
      .from(courseRatings)
      .where(
        and(
          eq(courseRatings.courseId, courseId),
          eq(courseRatings.userId, userId)
        )
      )
      .get()?.rating ?? null
  );
}

export function saveCourseRating(
  userId: number,
  courseId: number,
  rating: number
) {
  return saveCourseFeedback(userId, courseId, { rating }).ok;
}

export function getOwnCourseFeedback(userId: number, courseId: number) {
  return {
    rating: getUserCourseRating(userId, courseId),
    publicEntry:
      db
        .select({
          body: courseRatingPublications.body,
          showName: courseRatingPublications.showName,
        })
        .from(courseRatingPublications)
        .where(
          and(
            eq(courseRatingPublications.courseId, courseId),
            eq(courseRatingPublications.userId, userId)
          )
        )
        .get() ?? null,
    privateComment:
      db
        .select({
          body: courseRatingPrivateComments.body,
          instructorId: courseRatingPrivateComments.instructorId,
        })
        .from(courseRatingPrivateComments)
        .where(
          and(
            eq(courseRatingPrivateComments.courseId, courseId),
            eq(courseRatingPrivateComments.userId, userId)
          )
        )
        .get() ?? null,
  };
}

export type SavedFeedback = "stars" | "public" | "private" | "attribution";

export function saveCourseFeedback(
  userId: number,
  courseId: number,
  operations: CourseFeedbackOperations
): { ok: true; saved: SavedFeedback[] } | CourseFeedbackFailure {
  const { rating, showName, recipientId } = operations;
  if (
    rating !== undefined &&
    (!Number.isInteger(rating) || rating < 1 || rating > 5)
  ) {
    return {
      ok: false,
      status: 400,
      error: "Choose 1 to 5 stars.",
      field: "rating",
    };
  }
  for (const field of ["publicComment", "privateComment"] as const) {
    const comment = operations[field];
    if (
      comment?.action === "save" &&
      countRatingComment(comment.body) > MAX_RATING_COMMENT_LENGTH
    ) {
      return {
        ok: false,
        status: 400,
        error: "Enter 5,000 characters or fewer.",
        field,
      };
    }
  }
  const publicComment = operations.publicComment;
  const privateComment = operations.privateComment;
  const publicBody =
    publicComment?.action === "save" && publicComment.body.trim()
      ? normalizeRatingComment(publicComment.body)
      : undefined;
  const privateBody =
    privateComment?.action === "save" && privateComment.body.trim()
      ? normalizeRatingComment(privateComment.body)
      : undefined;

  return db.transaction(
    () => {
      const course = getCourseById(courseId);
      if (!course || !getUserById(userId)) {
        return {
          ok: false,
          status: 403,
          error: "You cannot edit feedback for this course.",
        };
      }
      const current = getOwnCourseFeedback(userId, courseId);
      const publishes = rating !== undefined || publicBody !== undefined;
      const changesAttribution =
        showName !== undefined && (publishes || current.publicEntry !== null);
      const removesPublic =
        publicComment?.action === "remove" && current.publicEntry?.body != null;
      const removesPrivate =
        privateComment?.action === "remove" && current.privateComment !== null;
      if (
        (publishes || privateBody !== undefined || changesAttribution) &&
        !canRateCourse(userId, course)
      ) {
        return {
          ok: false,
          status: 403,
          error:
            "Only enrolled students can post feedback for this published course.",
        };
      }
      if (current.rating === null && rating === undefined) {
        return {
          ok: false,
          status: 400,
          error: "Choose and confirm your star rating first.",
          field: "rating",
        };
      }
      if (showName !== undefined && !changesAttribution) {
        return {
          ok: false,
          status: 400,
          error:
            "Confirm a public rating or comment before selecting public attribution.",
        };
      }
      if (privateBody !== undefined && recipientId !== course.instructorId) {
        return {
          ok: false,
          status: 409,
          error:
            "The instructor changed. Review the new recipient before sending your private comment.",
          field: "privateComment",
        };
      }

      const saved: SavedFeedback[] = [];
      if (rating !== undefined) {
        db.insert(courseRatings)
          .values({ courseId, userId, rating })
          .onConflictDoUpdate({
            target: [courseRatings.courseId, courseRatings.userId],
            set: { rating },
          })
          .run();
        saved.push("stars");
      }

      if (publishes || changesAttribution || removesPublic) {
        const body = removesPublic ? null : publicBody;
        db.insert(courseRatingPublications)
          .values({
            courseId,
            userId,
            id: randomUUID(),
            body,
            showName,
            publishedAt: Date.now(),
          })
          .onConflictDoUpdate({
            target: [
              courseRatingPublications.courseId,
              courseRatingPublications.userId,
            ],
            set: {
              body: body === undefined ? courseRatingPublications.body : body,
              showName:
                showName === undefined
                  ? courseRatingPublications.showName
                  : showName,
            },
          })
          .run();
        if (body !== undefined) saved.push("public");
        if (changesAttribution) saved.push("attribution");
      }

      if (removesPublic) {
        const { id } = db
          .select({ id: courseRatingPublications.id })
          .from(courseRatingPublications)
          .where(
            and(
              eq(courseRatingPublications.courseId, courseId),
              eq(courseRatingPublications.userId, userId)
            )
          )
          .get()!;
        db.update(courseRatingReplies)
          .set({ hiddenAt: Date.now() })
          .where(
            and(
              eq(courseRatingReplies.publicationId, id),
              isNull(courseRatingReplies.hiddenAt)
            )
          )
          .run();
      }

      if (privateBody !== undefined) {
        const sentAt = Date.now();
        const instructorId = course.instructorId;
        if (
          current.privateComment?.body !== privateBody ||
          current.privateComment.instructorId !== instructorId
        ) {
          db.insert(courseRatingPrivateComments)
            .values({
              courseId,
              userId,
              instructorId,
              body: privateBody,
              sentAt,
            })
            .onConflictDoUpdate({
              target: [
                courseRatingPrivateComments.courseId,
                courseRatingPrivateComments.userId,
              ],
              set: { instructorId, body: privateBody, sentAt },
            })
            .run();
        }
        saved.push("private");
      } else if (removesPrivate) {
        db.delete(courseRatingPrivateComments)
          .where(
            and(
              eq(courseRatingPrivateComments.courseId, courseId),
              eq(courseRatingPrivateComments.userId, userId)
            )
          )
          .run();
        saved.push("private");
      }
      return { ok: true, saved };
    },
    { behavior: "immediate" }
  );
}

const PUBLIC_PAGE_SIZE = 10;

const publicationFields = {
  id: courseRatingPublications.id,
  rating: courseRatings.rating,
  body: courseRatingPublications.body,
  authorName: sql<
    string | null
  >`case when ${courseRatingPublications.showName} then ${users.name} else null end`,
};

export function getPublicCourseFeedback(courseId: number, page: number) {
  const offset =
    Number.isSafeInteger(page) &&
    page > 1 &&
    page <= Number.MAX_SAFE_INTEGER / PUBLIC_PAGE_SIZE
      ? (page - 1) * PUBLIC_PAGE_SIZE
      : 0;
  const entries = db
    .select(publicationFields)
    .from(courseRatingPublications)
    .innerJoin(
      courseRatings,
      and(
        eq(courseRatings.courseId, courseRatingPublications.courseId),
        eq(courseRatings.userId, courseRatingPublications.userId)
      )
    )
    .innerJoin(users, eq(users.id, courseRatingPublications.userId))
    .innerJoin(courses, eq(courses.id, courseRatingPublications.courseId))
    .where(
      and(
        eq(courseRatingPublications.courseId, courseId),
        eq(courses.status, CourseStatus.Published),
        isNull(courseRatingPublications.hiddenAt)
      )
    )
    .orderBy(
      desc(courseRatingPublications.publishedAt),
      desc(courseRatingPublications.id)
    )
    .limit(PUBLIC_PAGE_SIZE + 1)
    .offset(offset)
    .all();
  return {
    entries: entries.slice(0, PUBLIC_PAGE_SIZE),
    hasNext: entries.length > PUBLIC_PAGE_SIZE,
  };
}

export function getPublicFeedbackReplies(
  courseId: number,
  publicationIds: string[]
) {
  if (!publicationIds.length) return [];
  return db
    .select({
      id: courseRatingReplies.id,
      publicationId: courseRatingReplies.publicationId,
      name: users.name,
      role: courseRatingReplies.authorRole,
      body: courseRatingReplies.body,
    })
    .from(courseRatingReplies)
    .innerJoin(users, eq(courseRatingReplies.authorId, users.id))
    .innerJoin(
      courseRatingPublications,
      eq(courseRatingReplies.publicationId, courseRatingPublications.id)
    )
    .innerJoin(courses, eq(courseRatingPublications.courseId, courses.id))
    .where(
      and(
        inArray(courseRatingReplies.publicationId, publicationIds),
        eq(courseRatingPublications.courseId, courseId),
        eq(courses.status, CourseStatus.Published),
        isNull(courseRatingPublications.hiddenAt),
        sql`${courseRatingPublications.body} is not null`,
        isNull(courseRatingReplies.hiddenAt)
      )
    )
    .orderBy(courseRatingReplies.postedAt, courseRatingReplies.id)
    .all();
}

export function postPublicFeedbackReply(
  courseId: number,
  entryId: string,
  actorId: number,
  draft: string
) {
  const body = normalizeRatingComment(draft);
  if (!body.trim() || countRatingComment(body) > MAX_RATING_COMMENT_LENGTH)
    return 400;
  return db.transaction(
    () => {
      const course = getCourseById(courseId);
      if (!course || course.status !== CourseStatus.Published) return 404;
      const role = getCourseFeedbackStaffRole(actorId, course);
      if (!role) return 403;
      const parent = db
        .select({ body: courseRatingPublications.body })
        .from(courseRatingPublications)
        .where(
          and(
            eq(courseRatingPublications.id, entryId),
            eq(courseRatingPublications.courseId, courseId),
            isNull(courseRatingPublications.hiddenAt)
          )
        )
        .get();
      if (!parent?.body) return 404;
      db.insert(courseRatingReplies)
        .values({
          id: randomUUID(),
          publicationId: entryId,
          authorId: actorId,
          authorRole: role,
          body,
          postedAt: Date.now(),
        })
        .run();
      return 200;
    },
    { behavior: "immediate" }
  );
}

export function hidePublicFeedbackReply(
  courseId: number,
  replyId: string,
  actorId: number
) {
  return db.transaction(
    () => {
      const course = getCourseById(courseId);
      if (!course || !getCourseFeedbackStaffRole(actorId, course)) return false;
      const courseEntries = db
        .select({ id: courseRatingPublications.id })
        .from(courseRatingPublications)
        .where(eq(courseRatingPublications.courseId, courseId));
      return (
        db
          .update(courseRatingReplies)
          .set({
            hiddenAt: sql`coalesce(${courseRatingReplies.hiddenAt}, ${Date.now()})`,
          })
          .where(
            and(
              eq(courseRatingReplies.id, replyId),
              inArray(courseRatingReplies.publicationId, courseEntries)
            )
          )
          .run().changes === 1
      );
    },
    { behavior: "immediate" }
  );
}

export function getInstructorCourseFeedback(courseId: number, userId: number) {
  const course = getCourseById(courseId);
  if (
    !course ||
    course.instructorId !== userId ||
    getUserById(userId)?.role !== UserRole.Instructor
  )
    return null;
  const comments = db
    .select({
      id: courseRatingPrivateComments.userId,
      body: courseRatingPrivateComments.body,
      authorName: users.name,
      sentAt: courseRatingPrivateComments.sentAt,
    })
    .from(courseRatingPrivateComments)
    .innerJoin(users, eq(users.id, courseRatingPrivateComments.userId))
    .innerJoin(courses, eq(courses.id, courseRatingPrivateComments.courseId))
    .where(
      and(
        eq(courseRatingPrivateComments.courseId, courseId),
        eq(courseRatingPrivateComments.instructorId, userId),
        eq(courses.instructorId, userId)
      )
    )
    .orderBy(
      desc(courseRatingPrivateComments.sentAt),
      desc(courseRatingPrivateComments.userId)
    )
    .all();
  return { title: course.title, comments };
}

export function getPublicFeedbackForModeration(
  courseId: number,
  actorId: number
) {
  if (getUserById(actorId)?.role !== UserRole.Admin) return null;
  const course = getCourseById(courseId);
  if (!course) return null;
  const entries = db
    .select({
      ...publicationFields,
      hidden:
        sql<boolean>`${courseRatingPublications.hiddenAt} is not null`.mapWith(
          Boolean
        ),
    })
    .from(courseRatingPublications)
    .innerJoin(
      courseRatings,
      and(
        eq(courseRatings.courseId, courseRatingPublications.courseId),
        eq(courseRatings.userId, courseRatingPublications.userId)
      )
    )
    .innerJoin(users, eq(users.id, courseRatingPublications.userId))
    .where(eq(courseRatingPublications.courseId, courseId))
    .orderBy(
      desc(courseRatingPublications.publishedAt),
      desc(courseRatingPublications.id)
    )
    .all();
  return { title: course.title, entries };
}

export function hidePublicFeedback(
  courseId: number,
  entryId: string,
  actorId: number
) {
  return db.transaction(
    () => {
      const course = getCourseById(courseId);
      if (!course || !getCourseFeedbackStaffRole(actorId, course)) return false;
      return (
        db
          .update(courseRatingPublications)
          .set({
            hiddenAt: sql`coalesce(${courseRatingPublications.hiddenAt}, ${Date.now()})`,
          })
          .where(
            and(
              eq(courseRatingPublications.courseId, courseId),
              eq(courseRatingPublications.id, entryId)
            )
          )
          .run().changes === 1
      );
    },
    { behavior: "immediate" }
  );
}
