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

async function loadAnalytics(userId: number | null, query = "") {
  const courseId = String(base.course.id);
  const url = new URL(
    `http://localhost/instructor/${courseId}/analytics${query}`
  );
  const dataUrl = new URL(`${url.pathname}.data${url.search}`, url);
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
    enrollmentDateFilter: { kind: "all", start: "", end: "" },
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
    await expect(
      loadAnalytics(userId, "?start=2026-05-11&end=2026-05-11")
    ).rejects.toMatchObject({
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

it.each([
  { start: "2026-05-11", end: "2026-05-11", total: 3 },
  { start: "2026-05-10", end: "2026-05-11", total: 4 },
])(
  "includes both UTC days from $start through $end",
  async ({ start, end, total }) => {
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
    const recordedDates = [
      "2026-05-10T23:59:59.999Z",
      "2026-05-11T00:00:00.000Z",
      "2026-05-11T00:00:00.001Z",
      "2026-05-11T23:59:59.999Z",
      "2026-05-12T00:00:00.000Z",
      "2026-05-12T00:00:00.001Z",
    ];
    const students = testDb
      .insert(users)
      .values(
        recordedDates.map((_, index) => ({
          name: `Student ${index + 1}`,
          email: `student-${index + 1}@example.com`,
          role: UserRole.Student,
        }))
      )
      .returning()
      .all();
    testDb
      .insert(enrollments)
      .values([
        ...students.map((student, index) => ({
          userId: student.id,
          courseId: base.course.id,
          enrolledAt: recordedDates[index],
        })),
        {
          userId: base.user.id,
          courseId: otherCourse.id,
          enrolledAt: "2026-05-11T12:00:00.000Z",
        },
      ])
      .run();

    const analytics = await loadAnalytics(
      base.instructor.id,
      `?start=${start}&end=${end}`
    );

    expect(analytics.data).toMatchObject({
      enrollmentDateFilter: { kind: "range", start, end },
      enrollmentTotal: total,
    });
  }
);

it.each([
  {
    query: "?start=2026-05-11",
    start: "2026-05-11",
    end: "",
    error: "Enter both a start and an end date.",
  },
  {
    query: "?start=&end=",
    start: "",
    end: "",
    error: "Enter both a start and an end date.",
  },
  {
    query: "?start=May+11&end=2026-05-11",
    start: "May 11",
    end: "2026-05-11",
    error: "Enter valid dates in YYYY-MM-DD format.",
  },
  {
    query: "?start=2026-02-29&end=2026-03-01",
    start: "2026-02-29",
    end: "2026-03-01",
    error: "Enter valid dates in YYYY-MM-DD format.",
  },
  {
    query: "?start=2026-05-12&end=2026-05-11",
    start: "2026-05-12",
    end: "2026-05-11",
    error: "The start date must be on or before the end date.",
  },
])(
  "keeps the entered dates and reports an error for $query",
  async ({ query, start, end, error }) => {
    const analytics = await loadAnalytics(base.instructor.id, query);

    expect(analytics.data).toMatchObject({
      enrollmentDateFilter: { kind: "invalid", start, end, error },
      enrollmentTotal: null,
    });
  }
);

it("reports an empty selection for a valid range and restores the total when cleared", async () => {
  testDb
    .insert(enrollments)
    .values({
      userId: base.user.id,
      courseId: base.course.id,
      enrolledAt: "2026-05-12T08:00:00.000Z",
    })
    .run();

  const filtered = await loadAnalytics(
    base.instructor.id,
    "?start=2026-05-11&end=2026-05-11"
  );
  expect(filtered.data).toMatchObject({
    enrollmentDateFilter: {
      kind: "range",
      start: "2026-05-11",
      end: "2026-05-11",
    },
    enrollmentTotal: 0,
  });

  const cleared = await loadAnalytics(base.instructor.id);
  expect(cleared.data).toMatchObject({
    enrollmentDateFilter: { kind: "all", start: "", end: "" },
    enrollmentTotal: 1,
  });
});
