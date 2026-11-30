import { beforeEach, expect, it, vi } from "vitest";
import {
  courses,
  CourseStatus,
  enrollments,
  lessonProgress,
  LessonProgressStatus,
  lessons,
  modules,
  UserRole,
  users,
} from "~/db/schema";
import { instructorCourseRequest } from "~/test/instructor-course-request";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { loader as loadAnalytics } from "./instructor.$courseId.analytics";
import { loader as loadRoster } from "./instructor.$courseId.students";

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
});

function addUser(name: string, role: UserRole) {
  return testDb
    .insert(users)
    .values({ name, email: `${name}@example.com`, role })
    .returning()
    .get();
}

function enroll(userId: number, enrolledAt: string, courseId = base.course.id) {
  testDb.insert(enrollments).values({ userId, courseId, enrolledAt }).run();
}

function requestCourseRoute(
  route: "analytics" | "students",
  userId: number | null,
  query: string,
  suffix = ""
) {
  return instructorCourseRequest(base.course.id, route, userId, query, suffix);
}

it("lists the dashboard's same-day students at both UTC boundaries", async () => {
  const midnight = addUser("Midnight", UserRole.Student);
  const lastMoment = addUser("LastMoment", UserRole.Student);
  const nextDay = addUser("NextDay", UserRole.Student);
  const unrelated = addUser("Unrelated", UserRole.Student);
  const otherCourse = testDb
    .insert(courses)
    .values({
      title: "Other Course",
      slug: "other-course",
      description: "A second course",
      status: CourseStatus.Published,
      instructorId: base.instructor.id,
      categoryId: base.category.id,
    })
    .returning()
    .get();
  enroll(base.user.id, "2026-05-10T23:59:59.999Z");
  enroll(midnight.id, "2026-05-11T00:00:00.000Z");
  enroll(lastMoment.id, "2026-05-11T23:59:59.999Z");
  enroll(nextDay.id, "2026-05-12T00:00:00.000Z");
  enroll(unrelated.id, "2026-05-11T12:00:00.000Z", otherCourse.id);

  const query = "?start=2026-05-11&end=2026-05-11";
  const owner = base.instructor.id;
  const analytics = await loadAnalytics(
    await requestCourseRoute("analytics", owner, query)
  );
  const roster = await loadRoster(
    await requestCourseRoute("students", owner, query)
  );

  expect(roster).toMatchObject({
    data: {
      enrollmentDateFilter: {
        kind: "range",
        start: "2026-05-11",
        end: "2026-05-11",
      },
      students: [
        { userId: midnight.id, email: midnight.email },
        { userId: lastMoment.id, email: lastMoment.email },
      ],
    },
  });
  expect(analytics.data.enrollmentTotal).toBe(2);
});

it.each([
  {
    name: "All time",
    query: "",
    firstDate: "2026-04-12T00:00:00.000Z",
    monthlyEnrollments: [
      { month: "2026-04", count: 1 },
      { month: "2026-05", count: 0 },
      { month: "2026-06", count: 1 },
    ],
  },
  {
    name: "date range",
    query: "?start=2026-05-01&end=2026-06-30",
    firstDate: "2026-05-05T00:00:00.000Z",
    monthlyEnrollments: [
      { month: "2026-05", count: 1 },
      { month: "2026-06", count: 1 },
    ],
  },
])(
  "reconciles the dashboard and roster when students have duplicate enrollment records ($name)",
  async ({ query, firstDate, monthlyEnrollments }) => {
    const waiting = addUser("Waiting", UserRole.Student);
    const owner = base.instructor.id;
    const courseId = base.course.id;
    const courseModule = testDb
      .insert(modules)
      .values({ courseId, title: "Module 1", position: 0 })
      .returning()
      .get();
    const lesson = testDb
      .insert(lessons)
      .values({ moduleId: courseModule.id, title: "Lesson 1", position: 0 })
      .returning()
      .get();
    testDb
      .insert(lessonProgress)
      .values({
        userId: base.user.id,
        lessonId: lesson.id,
        status: LessonProgressStatus.Completed,
      })
      .run();

    const mayEnrollment = {
      userId: base.user.id,
      courseId,
      enrolledAt: "2026-05-05T00:00:00.000Z",
    };
    const completedAt = "2026-06-03T00:00:00.000Z";
    testDb
      .insert(enrollments)
      .values([
        { ...mayEnrollment, enrolledAt: "2026-06-07T00:00:00.000Z" },
        { ...mayEnrollment, completedAt },
        mayEnrollment,
        {
          ...mayEnrollment,
          enrolledAt: "2026-04-12T00:00:00.000Z",
          completedAt,
        },
        {
          userId: waiting.id,
          courseId,
          enrolledAt: "2026-06-01T00:00:00.000Z",
        },
      ])
      .run();

    const analytics = await loadAnalytics(
      await requestCourseRoute("analytics", owner, query)
    );
    const roster = await loadRoster(
      await requestCourseRoute("students", owner, query)
    );

    expect.soft(analytics.data).toMatchObject({
      enrollmentTotal: 2,
      monthlyEnrollments,
      courseCompletion: {
        kind: "available",
        notStarted: 1,
        started: 0,
        completed: 1,
        rate: 0.5,
      },
      lessonProgress: [
        { lessonId: lesson.id, completed: 1, reachedWithoutCompleting: 0 },
      ],
    });
    expect(roster.data.students).toMatchObject([
      { userId: base.user.id, enrolledAt: firstDate, completedAt },
      { userId: waiting.id, enrolledAt: "2026-06-01T00:00:00.000Z" },
    ]);
  }
);

it("uses current lesson progress for the roster and dashboard completion states", async () => {
  const repeated = addUser("Repeated", UserRole.Student);
  const started = addUser("Started", UserRole.Student);
  const finished = addUser("Finished", UserRole.Student);
  const courseId = base.course.id;
  const enrolledAt = "2026-05-11T12:00:00.000Z";
  const completedAt = "2026-05-12T12:00:00.000Z";
  const courseModule = testDb
    .insert(modules)
    .values({ courseId, title: "Module 1", position: 0 })
    .returning()
    .get();
  const firstLesson = testDb
    .insert(lessons)
    .values({ moduleId: courseModule.id, title: "First lesson", position: 0 })
    .returning()
    .get();
  testDb
    .insert(enrollments)
    .values({ userId: base.user.id, courseId, enrolledAt, completedAt })
    .run();
  testDb
    .insert(lessonProgress)
    .values({
      userId: base.user.id,
      lessonId: firstLesson.id,
      status: LessonProgressStatus.Completed,
    })
    .run();

  const addedLesson = testDb
    .insert(lessons)
    .values({ moduleId: courseModule.id, title: "Added lesson", position: 1 })
    .returning()
    .get();
  enroll(repeated.id, enrolledAt);
  enroll(started.id, enrolledAt);
  enroll(finished.id, enrolledAt);
  testDb
    .insert(lessonProgress)
    .values([
      {
        userId: repeated.id,
        lessonId: firstLesson.id,
        status: LessonProgressStatus.Completed,
      },
      {
        userId: repeated.id,
        lessonId: firstLesson.id,
        status: LessonProgressStatus.Completed,
      },
      {
        userId: repeated.id,
        lessonId: addedLesson.id,
        status: LessonProgressStatus.Completed,
      },
      {
        userId: started.id,
        lessonId: firstLesson.id,
        status: LessonProgressStatus.InProgress,
      },
      {
        userId: finished.id,
        lessonId: firstLesson.id,
        status: LessonProgressStatus.Completed,
      },
      {
        userId: finished.id,
        lessonId: addedLesson.id,
        status: LessonProgressStatus.Completed,
      },
    ])
    .run();

  const owner = base.instructor.id;
  const roster = await loadRoster(
    await requestCourseRoute("students", owner, "")
  );
  const analytics = await loadAnalytics(
    await requestCourseRoute("analytics", owner, "")
  );

  expect(roster.data.students).toMatchObject([
    { userId: base.user.id, completedAt, progress: 50, status: "started" },
    { userId: repeated.id, progress: 100, status: "completed" },
    { userId: started.id, progress: 0, status: "started" },
    {
      userId: finished.id,
      completedAt: null,
      progress: 100,
      status: "completed",
    },
  ]);
  expect(analytics.data.courseCompletion).toEqual({
    kind: "available",
    notStarted: 0,
    started: 2,
    completed: 2,
    rate: 0.5,
  });
});

const rosterRequestTypes = [
  { name: "page", suffix: "" },
  { name: "route-data", suffix: ".data" },
];

it.each(rosterRequestTypes)(
  "serves an authorized admin's roster as private, uncached data on a $name request",
  async ({ suffix }) => {
    const admin = addUser("Admin", UserRole.Admin);
    enroll(base.user.id, "2026-05-11T12:00:00.000Z");

    for (const query of ["", "?start=2026-05-11&end=2026-05-11"]) {
      const roster = await loadRoster(
        await requestCourseRoute("students", admin.id, query, suffix)
      );

      expect(roster.data.students).toMatchObject([{ email: base.user.email }]);
      expect(new Headers(roster.init?.headers).get("Cache-Control")).toBe(
        "private, no-store"
      );
    }
  }
);

it.each(rosterRequestTypes)(
  "denies signed-out visitors, students, and unrelated instructors on a direct $name request",
  async ({ suffix }) => {
    const otherInstructor = addUser("OtherInstructor", UserRole.Instructor);
    enroll(base.user.id, "2026-05-11T12:00:00.000Z");

    const denied = [
      { userId: null, status: 401 },
      { userId: base.user.id, status: 403 },
      { userId: otherInstructor.id, status: 403 },
    ];
    for (const query of ["", "?start=2026-05-11&end=2026-05-11"]) {
      for (const { userId, status } of denied) {
        const request = await requestCourseRoute(
          "students",
          userId,
          query,
          suffix
        );

        await expect(loadRoster(request)).rejects.toMatchObject({
          data: expect.not.stringContaining(base.user.email),
          init: { status, headers: { "Cache-Control": "private, no-store" } },
        });
      }
    }
  }
);

it("keeps an empty dashboard range empty in the roster and lists all course students when cleared", async () => {
  const other = addUser("OtherStudent", UserRole.Student);
  enroll(base.user.id, "2026-05-10T23:59:59.999Z");
  enroll(other.id, "2026-05-12T00:00:00.000Z");
  const owner = base.instructor.id;
  const query = "?start=2026-05-11&end=2026-05-11";

  const analytics = await loadAnalytics(
    await requestCourseRoute("analytics", owner, query)
  );
  const filtered = await loadRoster(
    await requestCourseRoute("students", owner, query)
  );
  const unfiltered = await loadRoster(
    await requestCourseRoute("students", owner, "")
  );

  expect(analytics.data.enrollmentTotal).toBe(0);
  expect(filtered.data).toMatchObject({
    enrollmentDateFilter: {
      kind: "range",
      start: "2026-05-11",
      end: "2026-05-11",
    },
    students: [],
  });
  expect(unfiltered.data).toMatchObject({
    enrollmentDateFilter: { kind: "all" },
    students: [{ userId: base.user.id }, { userId: other.id }],
  });
});

it("gives course staff the filter error without listing students for an invalid range", async () => {
  enroll(base.user.id, "2026-05-11T12:00:00.000Z");

  const roster = await loadRoster(
    await requestCourseRoute(
      "students",
      base.instructor.id,
      "?start=2026-05-11"
    )
  );

  expect(roster.data).toMatchObject({
    enrollmentDateFilter: {
      kind: "invalid",
      start: "2026-05-11",
      end: "",
      error: "Enter both a start and an end date.",
    },
    students: [],
  });
});
