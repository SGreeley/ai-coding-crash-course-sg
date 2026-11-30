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
