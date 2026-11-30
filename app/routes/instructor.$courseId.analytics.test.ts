import { RouterContextProvider } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import {
  courses,
  CourseStatus,
  enrollments,
  UserRole,
  users,
} from "~/db/schema";
import { setCurrentUserId } from "~/lib/session";
import { createTestDb, seedBaseData } from "~/test/setup";
import { loader } from "./instructor.$courseId.analytics";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
});

async function loadAnalytics(userId: number | null) {
  const courseId = String(base.course.id);
  const url = new URL(`http://localhost/instructor/${courseId}/analytics`);
  const dataUrl = `${url}.data`;
  const headers = new Headers();
  if (userId !== null) {
    const cookie = await setCurrentUserId(new Request(dataUrl), userId);
    headers.set("Cookie", cookie.split(";")[0]);
  }
  return loader({
    context: new RouterContextProvider(),
    params: { courseId },
    pattern: "/instructor/:courseId/analytics",
    request: new Request(dataUrl, { headers }),
    url,
  });
}

it("reports aggregate enrollment for the owning instructor, including completed enrollments and scoped to the course", async () => {
  const secondStudent = testDb
    .insert(users)
    .values({
      name: "Completed Student",
      email: "completed@example.com",
      role: UserRole.Student,
    })
    .returning()
    .get();
  const otherStudent = testDb
    .insert(users)
    .values({
      name: "Other Student",
      email: "other-student@example.com",
      role: UserRole.Student,
    })
    .returning()
    .get();
  const otherCourse = testDb
    .insert(courses)
    .values({
      title: "Other Course",
      slug: "other-course",
      description: "A separate test course",
      status: CourseStatus.Published,
      instructorId: base.instructor.id,
      categoryId: base.category.id,
    })
    .returning()
    .get();
  testDb
    .insert(enrollments)
    .values([
      { userId: base.user.id, courseId: base.course.id },
      {
        userId: secondStudent.id,
        courseId: base.course.id,
        completedAt: "2026-09-12T18:00:00.000Z",
      },
      { userId: otherStudent.id, courseId: otherCourse.id },
    ])
    .run();

  const analytics = await loadAnalytics(base.instructor.id);

  expect(analytics.data).toMatchObject({
    course: { id: base.course.id, title: "Test Course" },
    enrollmentTotal: 2,
  });
  const payload = JSON.stringify(analytics.data);
  for (const student of [base.user, secondStudent]) {
    expect(payload).not.toContain(student.name);
    expect(payload).not.toContain(student.email);
  }
});

it("denies direct requests from signed-out visitors, enrolled students, and unrelated instructors", async () => {
  const otherInstructor = testDb
    .insert(users)
    .values({
      name: "Other Instructor",
      email: "other-instructor@example.com",
      role: UserRole.Instructor,
    })
    .returning()
    .get();
  testDb
    .insert(enrollments)
    .values({ userId: base.user.id, courseId: base.course.id })
    .run();

  const requests = [
    { userId: null, status: 401 },
    { userId: base.user.id, status: 403 },
    { userId: otherInstructor.id, status: 403 },
  ];
  for (const { userId, status } of requests) {
    await expect(loadAnalytics(userId)).rejects.toMatchObject({
      init: { status },
    });
  }
});

it("reports zero enrollments for an empty course", async () => {
  const analytics = await loadAnalytics(base.instructor.id);

  expect(analytics.data).toMatchObject({
    course: { id: base.course.id, title: "Test Course" },
    enrollmentTotal: 0,
  });
});
