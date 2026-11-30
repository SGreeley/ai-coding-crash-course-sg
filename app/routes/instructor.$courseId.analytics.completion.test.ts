import { RouterContextProvider } from "react-router";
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

async function loadAnalytics(query = "") {
  const courseId = String(base.course.id);
  const url = new URL(
    `http://localhost/instructor/${courseId}/analytics${query}`
  );
  const dataUrl = new URL(`${url.pathname}.data${url.search}`, url);
  const cookie = await setCurrentUserId(
    new Request(dataUrl),
    base.instructor.id
  );
  return loader({
    context: new RouterContextProvider(),
    params: { courseId },
    pattern: "/instructor/:courseId/analytics",
    request: new Request(dataUrl, {
      headers: { Cookie: cookie.split(";")[0] },
    }),
    url,
  });
}

function addModule(courseId = base.course.id) {
  return testDb
    .insert(modules)
    .values({ courseId, title: "Current module", position: 0 })
    .returning()
    .get();
}

function addLesson(moduleId: number, position = 0) {
  return testDb
    .insert(lessons)
    .values({ moduleId, title: `Lesson ${position + 1}`, position })
    .returning()
    .get();
}

function addStudent(name: string) {
  return testDb
    .insert(users)
    .values({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role: UserRole.Student,
    })
    .returning()
    .get();
}

it("classifies each enrolled student once using distinct completions for all current lessons", async () => {
  const courseModule = addModule();
  const first = addLesson(courseModule.id);
  const second = addLesson(courseModule.id, 1);
  const started = addStudent("Started");
  const completed = addStudent("Completed");

  testDb
    .insert(enrollments)
    .values([
      {
        userId: base.user.id,
        courseId: base.course.id,
        completedAt: "2026-06-01T00:00:00.000Z",
      },
      { userId: started.id, courseId: base.course.id },
      { userId: completed.id, courseId: base.course.id },
    ])
    .run();

  testDb
    .insert(lessonProgress)
    .values([
      {
        userId: base.user.id,
        lessonId: first.id,
        status: LessonProgressStatus.NotStarted,
      },
      {
        userId: started.id,
        lessonId: first.id,
        status: LessonProgressStatus.Completed,
      },
      {
        userId: started.id,
        lessonId: first.id,
        status: LessonProgressStatus.Completed,
      },
      {
        userId: completed.id,
        lessonId: first.id,
        status: LessonProgressStatus.Completed,
      },
      {
        userId: completed.id,
        lessonId: second.id,
        status: LessonProgressStatus.Completed,
      },
    ])
    .run();

  const analytics = await loadAnalytics();

  expect(analytics.data).toMatchObject({
    enrollmentTotal: 3,
    courseCompletion: {
      kind: "available",
      notStarted: 1,
      started: 1,
      completed: 1,
      rate: 1 / 3,
    },
  });
});

it("makes course completion unavailable when enrolled students have no current lessons", async () => {
  addModule();
  testDb
    .insert(enrollments)
    .values({ userId: base.user.id, courseId: base.course.id })
    .run();

  const analytics = await loadAnalytics();

  expect(analytics.data).toMatchObject({
    enrollmentTotal: 1,
    courseCompletion: { kind: "no-lessons", rate: null },
  });
});

it("makes the rate unavailable when no enrollments match the date range", async () => {
  addLesson(addModule().id);
  testDb
    .insert(enrollments)
    .values({
      userId: base.user.id,
      courseId: base.course.id,
      enrolledAt: "2026-04-30T23:59:59.999Z",
    })
    .run();

  const analytics = await loadAnalytics("?start=2026-05-01&end=2026-05-31");

  expect(analytics.data).toMatchObject({
    enrollmentTotal: 0,
    courseCompletion: { kind: "no-enrollments", rate: null },
  });
});

it("uses current lessons and current progress for the selected course and enrollment dates", async () => {
  const mainModule = addModule();
  const mainLesson = addLesson(mainModule.id);
  const otherCourse = testDb
    .insert(courses)
    .values({
      title: "Other course",
      slug: "other-course",
      description: "A separate test course",
      status: CourseStatus.Published,
      instructorId: base.instructor.id,
      categoryId: base.category.id,
    })
    .returning()
    .get();
  const otherLesson = addLesson(addModule(otherCourse.id).id);
  const outsideRange = addStudent("Outside");
  const selectedWithoutProgress = addStudent("Waiting");
  testDb
    .insert(enrollments)
    .values([
      {
        userId: base.user.id,
        courseId: base.course.id,
        enrolledAt: "2026-05-19T12:00:00.000Z",
      },
      {
        userId: selectedWithoutProgress.id,
        courseId: base.course.id,
        enrolledAt: "2026-05-19T12:00:00.000Z",
      },
      {
        userId: outsideRange.id,
        courseId: base.course.id,
        enrolledAt: "2026-06-01T00:00:00.000Z",
      },
      {
        userId: selectedWithoutProgress.id,
        courseId: otherCourse.id,
        enrolledAt: "2026-05-19T12:00:00.000Z",
      },
    ])
    .run();

  testDb
    .insert(lessonProgress)
    .values([
      {
        userId: base.user.id,
        lessonId: mainLesson.id,
        status: LessonProgressStatus.Completed,
        completedAt: "2026-06-01T18:00:00.000Z",
      },
      {
        userId: outsideRange.id,
        lessonId: mainLesson.id,
        status: LessonProgressStatus.Completed,
      },
      {
        userId: selectedWithoutProgress.id,
        lessonId: otherLesson.id,
        status: LessonProgressStatus.InProgress,
      },
    ])
    .run();

  const query = "?start=2026-05-01&end=2026-05-31";
  const before = await loadAnalytics(query);
  expect(before.data).toMatchObject({
    enrollmentTotal: 2,
    courseCompletion: { notStarted: 1, started: 0, completed: 1, rate: 0.5 },
  });

  const addedLesson = addLesson(mainModule.id, 1);
  const afterAddingLesson = await loadAnalytics(query);
  expect(afterAddingLesson.data).toMatchObject({
    enrollmentTotal: 2,
    courseCompletion: { notStarted: 1, started: 1, completed: 0, rate: 0 },
  });

  testDb
    .insert(lessonProgress)
    .values({
      userId: base.user.id,
      lessonId: addedLesson.id,
      status: LessonProgressStatus.Completed,
      completedAt: "2026-06-02T18:00:00.000Z",
    })
    .run();
  const afterFinishingLesson = await loadAnalytics(query);
  expect(afterFinishingLesson.data.courseCompletion).toEqual(
    before.data.courseCompletion
  );
});
