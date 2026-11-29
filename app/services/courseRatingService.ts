import { randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "~/db";
import {
  courseRatingPrivateComments,
  courseFeedbackMessages,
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
import { getSharedCourseFeedbackAudiences } from "~/services/courseAudienceFeedbackService";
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
  const publication = db
    .select({
      body: courseRatingPublications.body,
      showName: courseRatingPublications.showName,
      audience: courseRatingPublications.audience,
    })
    .from(courseRatingPublications)
    .where(
      and(
        eq(courseRatingPublications.courseId, courseId),
        eq(courseRatingPublications.userId, userId)
      )
    )
    .get();
  const restricted = db
    .select({
      body: courseFeedbackMessages.body,
      audience: courseFeedbackMessages.audience,
      instructorId: courseFeedbackMessages.instructorId,
    })
    .from(courseFeedbackMessages)
    .where(
      and(
        eq(courseFeedbackMessages.courseId, courseId),
        eq(courseFeedbackMessages.ratingUserId, userId)
      )
    )
    .get();
  return {
    rating: getUserCourseRating(userId, courseId),
    publicEntry: publication
      ? { body: publication.body, showName: publication.showName }
      : null,
    commentAudience:
      restricted?.audience ?? publication?.audience ?? ("site" as const),
    restrictedComment: restricted
      ? { body: restricted.body, instructorId: restricted.instructorId }
      : null,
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

export type SavedFeedback =
  "stars" | "public" | "private" | "attribution" | "restricted";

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
  const primaryBody =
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
      const audience = operations.commentAudience ?? current.commentAudience;
      const sharedAudience =
        audience === "site" || audience === "enrolled" ? audience : undefined;
      const publicBody = sharedAudience ? primaryBody : undefined;
      const restrictedBody = sharedAudience ? undefined : primaryBody;
      const publishes = rating !== undefined || publicBody !== undefined;
      const changesAttribution =
        showName !== undefined && (publishes || current.publicEntry !== null);
      const removesPublic =
        current.publicEntry?.body != null &&
        (publicComment?.action === "remove" || restrictedBody !== undefined);
      const removesRestricted =
        current.restrictedComment !== null &&
        (publicComment?.action === "remove" || publicBody !== undefined);
      const removesPrivate =
        privateComment?.action === "remove" && current.privateComment !== null;
      if (
        (publishes ||
          primaryBody !== undefined ||
          privateBody !== undefined ||
          changesAttribution) &&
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
      const firstTargetsInstructor =
        restrictedBody !== undefined && audience === "instructor";
      if (firstTargetsInstructor && privateBody !== undefined) {
        return {
          ok: false,
          status: 400,
          error: "Choose which comment to send to the instructor.",
          field: "publicComment",
        };
      }
      if (
        (privateBody !== undefined || firstTargetsInstructor) &&
        recipientId !== course.instructorId
      ) {
        return {
          ok: false,
          status: 409,
          error:
            "The instructor changed. Review the new recipient before sending your private comment.",
          field: firstTargetsInstructor ? "publicComment" : "privateComment",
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
        const nextAudience =
          publicBody !== undefined ? sharedAudience : undefined;
        db.insert(courseRatingPublications)
          .values({
            courseId,
            userId,
            id: randomUUID(),
            body,
            audience: nextAudience,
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
              audience: nextAudience ?? courseRatingPublications.audience,
              showName:
                showName === undefined
                  ? courseRatingPublications.showName
                  : showName,
            },
          })
          .run();
        if (body !== undefined && restrictedBody === undefined)
          saved.push("public");
        if (changesAttribution) saved.push("attribution");
      }

      if (
        removesPublic ||
        (publicBody !== undefined &&
          current.publicEntry?.body != null &&
          audience !== current.commentAudience)
      ) {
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

      const restrictedKey = and(
        eq(courseFeedbackMessages.courseId, courseId),
        eq(courseFeedbackMessages.ratingUserId, userId)
      );
      if (
        restrictedBody !== undefined &&
        (audience === "instructor" || audience === "admins")
      ) {
        const next = {
          audience,
          instructorId: audience === "instructor" ? course.instructorId : null,
          reportedInstructorId:
            audience === "admins" ? course.instructorId : null,
          body: restrictedBody,
          postedAt: Date.now(),
        };
        if (current.restrictedComment) {
          db.update(courseFeedbackMessages)
            .set({
              ...next,
              reportedInstructorId:
                audience === "admins" && current.commentAudience === "admins"
                  ? sql`coalesce(${courseFeedbackMessages.reportedInstructorId}, ${course.instructorId})`
                  : next.reportedInstructorId,
            })
            .where(restrictedKey)
            .run();
        } else {
          db.insert(courseFeedbackMessages)
            .values({
              ...next,
              id: randomUUID(),
              courseId,
              authorId: userId,
              authorRole: UserRole.Student,
              ratingUserId: userId,
            })
            .run();
        }
        saved.push("restricted");
      } else if (removesRestricted) {
        db.delete(courseFeedbackMessages).where(restrictedKey).run();
        if (publicBody === undefined) saved.push("restricted");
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

export function getPublicCourseFeedback(
  courseId: number,
  page: number,
  viewerId: number | null
) {
  const audiences = getSharedCourseFeedbackAudiences(courseId, viewerId);
  if (!audiences.length) return { entries: [], hasNext: false };
  const canReadEnrolledComments = audiences.includes("enrolled");
  const offset =
    Number.isSafeInteger(page) &&
    page > 1 &&
    page <= Number.MAX_SAFE_INTEGER / PUBLIC_PAGE_SIZE
      ? (page - 1) * PUBLIC_PAGE_SIZE
      : 0;
  const entries = db
    .select({
      ...publicationFields,
      body: canReadEnrolledComments
        ? courseRatingPublications.body
        : sql<
            string | null
          >`case when ${courseRatingPublications.audience} = 'site' then ${courseRatingPublications.body} else null end`,
      audience: canReadEnrolledComments
        ? courseRatingPublications.audience
        : sql<"site">`'site'`,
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
  publicationIds: string[],
  viewerId: number | null
) {
  const audiences = getSharedCourseFeedbackAudiences(courseId, viewerId);
  if (!publicationIds.length || !audiences.length) return [];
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
        inArray(courseRatingPublications.audience, audiences),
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
