import { and, count, eq, inArray, sql } from "drizzle-orm";
import { db } from "~/db";
import { courseRatings, courses, CourseStatus, UserRole } from "~/db/schema";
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
  return db.transaction(
    () => {
      const course = getCourseById(courseId);
      if (!course || !canRateCourse(userId, course)) return false;

      db.insert(courseRatings)
        .values({ courseId, userId, rating })
        .onConflictDoUpdate({
          target: [courseRatings.courseId, courseRatings.userId],
          set: { rating },
        })
        .run();
      return true;
    },
    { behavior: "immediate" }
  );
}
