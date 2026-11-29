import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  courseRatings,
  courses,
  CourseStatus,
  enrollments,
  users,
} from "~/db/schema";
import { createTestDb, seedBaseData } from "~/test/setup";
import {
  getCourseRatingSummaries,
  getUserCourseRating,
  saveCourseRating,
} from "./courseRatingService";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

describe("course ratings", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  it("updates one rating per student and averages ratings for the requested courses", () => {
    const secondStudent = testDb
      .insert(users)
      .values({
        name: "Second Student",
        email: "second@example.com",
        role: base.user.role,
      })
      .returning()
      .get();
    testDb
      .insert(enrollments)
      .values([
        { userId: base.user.id, courseId: base.course.id },
        { userId: secondStudent.id, courseId: base.course.id },
      ])
      .run();

    expect(getUserCourseRating(base.user.id, base.course.id)).toBeNull();
    expect(getCourseRatingSummaries([base.course.id]).has(base.course.id)).toBe(
      false
    );
    expect(getCourseRatingSummaries([]).size).toBe(0);
    expect(saveCourseRating(base.user.id, base.course.id, 5)).toBe(true);
    expect(saveCourseRating(secondStudent.id, base.course.id, 2)).toBe(true);
    expect(
      getCourseRatingSummaries([base.course.id]).get(base.course.id)
    ).toEqual({
      average: 3.5,
      count: 2,
    });
    expect(saveCourseRating(base.user.id, base.course.id, 4)).toBe(true);
    expect(getUserCourseRating(base.user.id, base.course.id)).toBe(4);
    expect(
      getCourseRatingSummaries([base.course.id]).get(base.course.id)
    ).toEqual({
      average: 3,
      count: 2,
    });
  });

  it("requires a student enrolled in a published course and rejects its instructor", () => {
    expect(saveCourseRating(base.user.id, base.course.id, 5)).toBe(false);
    testDb
      .insert(enrollments)
      .values([
        { userId: base.user.id, courseId: base.course.id },
        { userId: base.instructor.id, courseId: base.course.id },
      ])
      .run();
    expect(saveCourseRating(base.instructor.id, base.course.id, 5)).toBe(false);
    testDb
      .update(courses)
      .set({ status: CourseStatus.Archived })
      .where(eq(courses.id, base.course.id))
      .run();
    expect(saveCourseRating(base.user.id, base.course.id, 5)).toBe(false);
    expect(getCourseRatingSummaries([base.course.id]).size).toBe(0);
  });

  it("rejects out-of-range and fractional ratings at the database boundary", () => {
    for (const rating of [0, 6, 2.5]) {
      expect(() =>
        testDb
          .insert(courseRatings)
          .values({ courseId: base.course.id, userId: base.user.id, rating })
          .run()
      ).toThrow();
    }
  });

  it("removes ratings when a course is deleted", () => {
    testDb
      .insert(courseRatings)
      .values({ courseId: base.course.id, userId: base.user.id, rating: 3 })
      .run();
    testDb.delete(courses).where(eq(courses.id, base.course.id)).run();
    expect(testDb.select().from(courseRatings).all()).toEqual([]);
  });
});
