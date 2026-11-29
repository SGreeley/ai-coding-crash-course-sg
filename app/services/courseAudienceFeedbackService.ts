import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { db } from "~/db";
import {
  courseFeedbackMessages,
  courseRatingPrivateComments,
  courseRatingPublications,
  courses,
  CourseStatus,
  UserRole,
  users,
} from "~/db/schema";
import {
  type CourseFeedbackAudience,
  countRatingComment,
  isCourseFeedbackAudience,
  MAX_RATING_COMMENT_LENGTH,
  normalizeRatingComment,
} from "~/lib/course-feedback";
import { getCourseById } from "~/services/courseService";
import { isUserEnrolled } from "~/services/enrollmentService";
import { getUserById } from "~/services/userService";

type Course = Pick<
  typeof courses.$inferSelect,
  "id" | "status" | "instructorId"
>;
type SharedAudience = "site" | "enrolled";

function isSharedAudience(
  audience: CourseFeedbackAudience
): audience is SharedAudience {
  return audience === "site" || audience === "enrolled";
}

function courseStaff(role: UserRole, userId: number, course: Course) {
  return (
    role === UserRole.Admin ||
    (role === UserRole.Instructor && userId === course.instructorId)
  );
}

export function canPostCourseAudienceFeedback(
  course: Course,
  viewerId: number | null
) {
  if (viewerId === null || course.status !== CourseStatus.Published)
    return false;
  return getUserById(viewerId) !== undefined;
}

export function getSharedCourseFeedbackAudiences(
  courseId: number,
  viewerId: number | null
): SharedAudience[] {
  if (viewerId === null) return [];
  const role = getUserById(viewerId)?.role;
  const course = getCourseById(courseId);
  if (!role || !course || course.status !== CourseStatus.Published) return [];
  return courseStaff(role, viewerId, course) ||
    isUserEnrolled(viewerId, courseId)
    ? ["site", "enrolled"]
    : ["site"];
}

type AudienceMessageInput = {
  body: string;
  audience: CourseFeedbackAudience;
  recipientId?: number | null;
  parentId?: string | null;
};

type MessageResult =
  { ok: true } | { ok: false; status: number; error: string };

export function saveCourseAudienceMessage(
  courseId: number,
  viewerId: number,
  input: AudienceMessageInput
): MessageResult {
  const body = normalizeRatingComment(input.body);
  if (!body.trim() || countRatingComment(body) > MAX_RATING_COMMENT_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: "Enter a comment of 1 to 5,000 characters.",
    };
  }
  if (!isCourseFeedbackAudience(input.audience)) {
    return { ok: false, status: 400, error: "Choose a feedback audience." };
  }

  return db.transaction(
    () => {
      const course = getCourseById(courseId);
      const role = getUserById(viewerId)?.role;
      if (!course || !role || course.status !== CourseStatus.Published) {
        return {
          ok: false,
          status: 403,
          error: "You cannot send feedback about this course.",
        };
      }
      const staff = courseStaff(role, viewerId, course);
      const enrolledStudent =
        role === UserRole.Student && isUserEnrolled(viewerId, courseId);
      const canParticipate = staff || enrolledStudent;
      if (!canParticipate && (input.audience !== "admins" || input.parentId)) {
        return {
          ok: false,
          status: 403,
          error:
            "Enroll in the course to join its discussion. You can still contact site admins.",
        };
      }

      let audience = input.audience;
      if (input.parentId) {
        const parent = db
          .select({ audience: courseFeedbackMessages.audience })
          .from(courseFeedbackMessages)
          .where(
            and(
              eq(courseFeedbackMessages.id, input.parentId),
              eq(courseFeedbackMessages.courseId, courseId),
              isNull(courseFeedbackMessages.parentId),
              isNull(courseFeedbackMessages.hiddenAt),
              inArray(courseFeedbackMessages.audience, ["site", "enrolled"])
            )
          )
          .get();
        if (
          !parent ||
          (!staff && !(enrolledStudent && parent.audience === "enrolled"))
        ) {
          return {
            ok: false,
            status: 404,
            error: "That discussion does not accept replies from this account.",
          };
        }
        if (audience !== parent.audience) {
          return {
            ok: false,
            status: 400,
            error: "Replies must use the discussion’s audience.",
          };
        }
        audience = parent.audience;
      }
      if (
        audience === "instructor" &&
        input.recipientId !== course.instructorId
      ) {
        return {
          ok: false,
          status: 409,
          error:
            "The assigned instructor changed. Reopen the form and review the new recipient.",
        };
      }

      db.insert(courseFeedbackMessages)
        .values({
          id: randomUUID(),
          courseId,
          authorId: viewerId,
          authorRole: role,
          parentId: input.parentId ?? null,
          audience,
          instructorId: audience === "instructor" ? course.instructorId : null,
          reportedInstructorId:
            audience === "admins" ? course.instructorId : null,
          body,
          postedAt: Date.now(),
        })
        .run();
      return { ok: true };
    },
    { behavior: "immediate" }
  );
}

const messageFields = {
  id: courseFeedbackMessages.id,
  authorName: users.name,
  authorRole: courseFeedbackMessages.authorRole,
  body: courseFeedbackMessages.body,
};

export function getCourseAudienceThreads(
  courseId: number,
  viewerId: number | null
) {
  const audiences = getSharedCourseFeedbackAudiences(courseId, viewerId);
  if (!audiences.length) return [];
  const threads = db
    .select({
      ...messageFields,
      audience: sql<SharedAudience>`${courseFeedbackMessages.audience}`,
    })
    .from(courseFeedbackMessages)
    .innerJoin(users, eq(users.id, courseFeedbackMessages.authorId))
    .where(
      and(
        eq(courseFeedbackMessages.courseId, courseId),
        inArray(courseFeedbackMessages.audience, audiences),
        isNull(courseFeedbackMessages.parentId),
        isNull(courseFeedbackMessages.hiddenAt)
      )
    )
    .orderBy(
      desc(courseFeedbackMessages.postedAt),
      desc(courseFeedbackMessages.id)
    )
    .all();
  if (!threads.length) return [];
  const replies = db
    .select({ ...messageFields, parentId: courseFeedbackMessages.parentId })
    .from(courseFeedbackMessages)
    .innerJoin(users, eq(users.id, courseFeedbackMessages.authorId))
    .where(
      and(
        eq(courseFeedbackMessages.courseId, courseId),
        inArray(courseFeedbackMessages.audience, audiences),
        inArray(
          courseFeedbackMessages.parentId,
          threads.map(({ id }) => id)
        ),
        isNull(courseFeedbackMessages.hiddenAt)
      )
    )
    .orderBy(
      asc(courseFeedbackMessages.postedAt),
      asc(courseFeedbackMessages.id)
    )
    .all();
  const byThread = new Map<
    string,
    Omit<(typeof replies)[number], "parentId">[]
  >();
  for (const { parentId, ...reply } of replies) {
    if (!parentId) continue;
    const threadReplies = byThread.get(parentId) ?? [];
    threadReplies.push(reply);
    byThread.set(parentId, threadReplies);
  }
  return threads.map((thread) => ({
    ...thread,
    replies: byThread.get(thread.id) ?? [],
  }));
}

export function hideCourseAudienceMessage(
  courseId: number,
  viewerId: number,
  id: string
) {
  return db.transaction(
    () => {
      const course = getCourseById(courseId);
      const role = getUserById(viewerId)?.role;
      if (!course || !role || !courseStaff(role, viewerId, course))
        return false;
      return (
        db
          .update(courseFeedbackMessages)
          .set({
            hiddenAt: sql`coalesce(${courseFeedbackMessages.hiddenAt}, ${Date.now()})`,
          })
          .where(
            and(
              eq(courseFeedbackMessages.id, id),
              eq(courseFeedbackMessages.courseId, courseId),
              inArray(courseFeedbackMessages.audience, ["site", "enrolled"])
            )
          )
          .run().changes === 1
      );
    },
    { behavior: "immediate" }
  );
}

const inboxFields = {
  ...messageFields,
  sentAt: courseFeedbackMessages.postedAt,
};

export function getAdminFeedbackInbox(userId: number) {
  if (getUserById(userId)?.role !== UserRole.Admin) return null;
  return db
    .select({ ...inboxFields, courseTitle: courses.title })
    .from(courseFeedbackMessages)
    .innerJoin(users, eq(users.id, courseFeedbackMessages.authorId))
    .innerJoin(courses, eq(courses.id, courseFeedbackMessages.courseId))
    .where(
      and(
        eq(courseFeedbackMessages.audience, "admins"),
        ne(courses.instructorId, userId),
        or(
          isNull(courseFeedbackMessages.reportedInstructorId),
          ne(courseFeedbackMessages.reportedInstructorId, userId)
        )
      )
    )
    .orderBy(
      desc(courseFeedbackMessages.postedAt),
      desc(courseFeedbackMessages.id)
    )
    .all();
}

export function getInstructorFeedbackInbox(courseId: number, userId: number) {
  const course = getCourseById(courseId);
  if (
    !course ||
    course.instructorId !== userId ||
    getUserById(userId)?.role !== UserRole.Instructor
  )
    return null;
  return db
    .select(inboxFields)
    .from(courseFeedbackMessages)
    .innerJoin(users, eq(users.id, courseFeedbackMessages.authorId))
    .innerJoin(courses, eq(courses.id, courseFeedbackMessages.courseId))
    .where(
      and(
        eq(courseFeedbackMessages.courseId, courseId),
        eq(courses.instructorId, userId),
        eq(courseFeedbackMessages.instructorId, userId),
        eq(courseFeedbackMessages.audience, "instructor")
      )
    )
    .orderBy(
      desc(courseFeedbackMessages.postedAt),
      desc(courseFeedbackMessages.id)
    )
    .all();
}

export function getSentCourseFeedback(userId: number) {
  const messages = db
    .select({
      ...inboxFields,
      courseTitle: courses.title,
      audience: courseFeedbackMessages.audience,
    })
    .from(courseFeedbackMessages)
    .innerJoin(users, eq(users.id, courseFeedbackMessages.authorId))
    .innerJoin(courses, eq(courses.id, courseFeedbackMessages.courseId))
    .where(eq(courseFeedbackMessages.authorId, userId))
    .orderBy(
      desc(courseFeedbackMessages.postedAt),
      desc(courseFeedbackMessages.id)
    )
    .all();
  const ratingComments = db
    .select({
      id: courseRatingPublications.id,
      courseTitle: courses.title,
      authorName: users.name,
      body: courseRatingPublications.body,
      sentAt: courseRatingPublications.publishedAt,
      audience: courseRatingPublications.audience,
    })
    .from(courseRatingPublications)
    .innerJoin(users, eq(users.id, courseRatingPublications.userId))
    .innerJoin(courses, eq(courses.id, courseRatingPublications.courseId))
    .where(eq(courseRatingPublications.userId, userId))
    .all()
    .flatMap((entry) =>
      entry.body === null
        ? []
        : [{ ...entry, body: entry.body, authorRole: UserRole.Student }]
    );
  const instructorNotes = db
    .select({
      courseId: courseRatingPrivateComments.courseId,
      courseTitle: courses.title,
      authorName: users.name,
      body: courseRatingPrivateComments.body,
      sentAt: courseRatingPrivateComments.sentAt,
    })
    .from(courseRatingPrivateComments)
    .innerJoin(users, eq(users.id, courseRatingPrivateComments.userId))
    .innerJoin(courses, eq(courses.id, courseRatingPrivateComments.courseId))
    .where(eq(courseRatingPrivateComments.userId, userId))
    .all()
    .map(({ courseId, ...entry }) => ({
      ...entry,
      id: `instructor-note-${courseId}`,
      authorRole: UserRole.Student,
      audience: "instructor" as const,
    }));
  return [...messages, ...ratingComments, ...instructorNotes].sort(
    (a, b) => b.sentAt - a.sentAt || a.id.localeCompare(b.id)
  );
}
