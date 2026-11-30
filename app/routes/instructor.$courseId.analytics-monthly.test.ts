import { beforeEach, expect, it, vi } from "vitest";
import { enrollments, UserRole, users } from "~/db/schema";
import { instructorCourseRequest } from "~/test/instructor-course-request";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { loader } from "./instructor.$courseId.analytics";

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
  const enrollmentDates = [
    "2026-03-11T23:59:59.999Z",
    "2026-01-01T00:00:00.000Z",
    "2025-12-31T23:59:59.999Z",
    "2026-03-12T00:00:00.000Z",
  ];
  const students = testDb
    .insert(users)
    .values(
      enrollmentDates.map((_, index) => ({
        name: `Student ${index + 1}`,
        email: `student-${index + 1}@example.com`,
        role: UserRole.Student,
      }))
    )
    .returning()
    .all();
  testDb
    .insert(enrollments)
    .values(
      students.map((student, index) => ({
        userId: student.id,
        courseId: base.course.id,
        enrolledAt: enrollmentDates[index],
      }))
    )
    .run();
});

async function loadAnalytics(query = "") {
  return loader(
    await instructorCourseRequest(
      base.course.id,
      "analytics",
      base.instructor.id,
      query
    )
  );
}

it("reports all enrollment months in UTC order, including a month with no enrollments", async () => {
  const analytics = await loadAnalytics();

  expect(analytics.data).toMatchObject({
    enrollmentTotal: 4,
    monthlyEnrollments: [
      { month: "2025-12", count: 1 },
      { month: "2026-01", count: 1 },
      { month: "2026-02", count: 0 },
      { month: "2026-03", count: 2 },
    ],
  });
});

it("reports every selected month while counting only enrollments on the exact dates", async () => {
  const analytics = await loadAnalytics("?start=2026-01-02&end=2026-03-11");

  expect(analytics.data).toMatchObject({
    enrollmentTotal: 1,
    monthlyEnrollments: [
      { month: "2026-01", count: 0 },
      { month: "2026-02", count: 0 },
      { month: "2026-03", count: 1 },
    ],
  });
});

it("reports no monthly rows for a valid range with no matching enrollments", async () => {
  const analytics = await loadAnalytics("?start=2026-02-01&end=2026-02-28");

  expect(analytics.data).toMatchObject({
    enrollmentTotal: 0,
    monthlyEnrollments: [],
  });
});

it("extends All time through the latest recorded month without counting a student twice", async () => {
  const firstEnrollment = testDb.select().from(enrollments).get()!;
  testDb
    .insert(enrollments)
    .values({
      userId: firstEnrollment.userId,
      courseId: base.course.id,
      enrolledAt: "2026-05-01T00:00:00.000Z",
    })
    .run();

  const analytics = await loadAnalytics();

  expect(analytics.data).toMatchObject({
    enrollmentTotal: 4,
    monthlyEnrollments: [
      { month: "2025-12", count: 1 },
      { month: "2026-01", count: 1 },
      { month: "2026-02", count: 0 },
      { month: "2026-03", count: 2 },
      { month: "2026-04", count: 0 },
      { month: "2026-05", count: 0 },
    ],
  });
});

it("keeps long ranges navigable while preserving zero months and cohort totals", async () => {
  const range = "?start=2021-01-01&end=2026-03-31";
  const first = await loadAnalytics(range);
  const last = await loadAnalytics(range + "&monthPage=999");

  expect(first.data.monthlyEnrollmentPage).toEqual({ page: 1, totalPages: 2 });
  expect(first.data.monthlyEnrollments).toHaveLength(60);
  expect(first.data.monthlyEnrollments[0]).toEqual({
    month: "2021-01",
    count: 0,
  });
  expect(first.data.monthlyEnrollments.at(-1)).toEqual({
    month: "2025-12",
    count: 1,
  });
  expect(last.data).toMatchObject({
    enrollmentTotal: 4,
    monthlyEnrollmentPage: { page: 2, totalPages: 2 },
    monthlyEnrollments: [
      { month: "2026-01", count: 1 },
      { month: "2026-02", count: 0 },
      { month: "2026-03", count: 2 },
    ],
  });
});
