import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub, RouterContextProvider } from "react-router";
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
import AdminCourses, { loader as loadAdminCourses } from "./admin.courses";
import { loader as loadAnalytics } from "./instructor.$courseId.analytics";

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

function addUser(name: string, role: UserRole) {
  return testDb
    .insert(users)
    .values({ name, email: `${name}@example.com`, role })
    .returning()
    .get();
}

function addCourse(instructorId: number) {
  return testDb
    .insert(courses)
    .values({
      title: "Second Course",
      slug: "second-course",
      description: "A second test course",
      status: CourseStatus.Draft,
      instructorId,
      categoryId: base.category.id,
    })
    .returning()
    .get();
}

async function requestAs(path: string, userId: number | null) {
  const url = new URL(path, "http://localhost");
  const headers = new Headers();
  if (userId !== null) {
    const cookie = await setCurrentUserId(new Request(url), userId);
    headers.set("Cookie", cookie.split(";")[0]);
  }
  return new Request(url, { headers });
}

async function requestCourseManagement(userId: number | null) {
  const path = "/admin/courses";
  const request = await requestAs(path, userId);
  return loadAdminCourses({
    context: new RouterContextProvider(),
    params: {},
    pattern: path,
    request,
    url: new URL(request.url),
  });
}

async function requestAnalytics(
  courseId: number,
  userId: number | null,
  suffix: string
) {
  const path = `/instructor/${courseId}/analytics`;
  const request = await requestAs(`${path}${suffix}`, userId);
  return loadAnalytics({
    context: new RouterContextProvider(),
    params: { courseId: String(courseId) },
    pattern: "/instructor/:courseId/analytics",
    request,
    url: new URL(path, request.url),
  });
}

it("gives site admins a keyboard-focusable Analytics link named for each course", async () => {
  const admin = addUser("Admin", UserRole.Admin);
  const otherInstructor = addUser("OtherInstructor", UserRole.Instructor);
  const otherCourse = addCourse(otherInstructor.id);
  const path = "/admin/courses";
  const loaderData = await requestCourseManagement(admin.id);
  const Router = createRoutesStub([
    { id: "admin-courses", path, Component: AdminCourses },
  ]);

  const markup = renderToStaticMarkup(
    <Router
      initialEntries={[path]}
      hydrationData={{ loaderData: { "admin-courses": loaderData } }}
    />
  );

  for (const course of [base.course, otherCourse]) {
    const link = markup.match(
      new RegExp(
        `<a\\b[^>]* href="/instructor/${course.id}/analytics"[^>]*>Analytics</a>`
      )
    )?.[0];
    expect(link, `Analytics link for ${course.title}`).toBeDefined();
    expect(link).toContain(`aria-label="Analytics for ${course.title}"`);
    expect(link).not.toMatch(/tabindex="-\d+"/i);
  }
});

it("keeps course management and its Analytics links restricted to site admins", async () => {
  await expect(requestCourseManagement(null)).rejects.toMatchObject({
    init: { status: 401 },
  });
  for (const user of [base.instructor, base.user]) {
    await expect(requestCourseManagement(user.id)).rejects.toMatchObject({
      init: { status: 403 },
    });
  }
});

const requestTypes = [
  { name: "page", suffix: "" },
  { name: "route-data", suffix: ".data" },
];

it.each(requestTypes)(
  "reports the owning instructor's course enrollment total to a site admin on a $name request",
  async ({ suffix }) => {
    const admin = addUser("Admin", UserRole.Admin);
    const otherInstructor = addUser("OtherInstructor", UserRole.Instructor);
    const otherCourse = addCourse(otherInstructor.id);
    testDb
      .insert(enrollments)
      .values({ userId: base.user.id, courseId: base.course.id })
      .run();

    const cases = [
      { course: base.course, owner: base.instructor, total: 1 },
      { course: otherCourse, owner: otherInstructor, total: 0 },
    ];
    for (const { course, owner, total } of cases) {
      const adminAnalytics = await requestAnalytics(
        course.id,
        admin.id,
        suffix
      );
      const ownerAnalytics = await requestAnalytics(
        course.id,
        owner.id,
        suffix
      );
      expect(adminAnalytics.data).toMatchObject({
        course: { id: course.id, title: course.title },
        enrollmentTotal: total,
      });
      expect(adminAnalytics.data.enrollmentTotal).toBe(
        ownerAnalytics.data.enrollmentTotal
      );
    }
  }
);

it.each(requestTypes)(
  "denies Analytics to signed-out visitors, enrolled students and unrelated instructors on a $name request",
  async ({ suffix }) => {
    const otherInstructor = addUser("OtherInstructor", UserRole.Instructor);
    testDb
      .insert(enrollments)
      .values({ userId: base.user.id, courseId: base.course.id })
      .run();

    const denied = [
      { userId: null, status: 401 },
      { userId: base.user.id, status: 403 },
      { userId: otherInstructor.id, status: 403 },
    ];
    for (const { userId, status } of denied) {
      await expect(
        requestAnalytics(base.course.id, userId, suffix)
      ).rejects.toMatchObject({ init: { status } });
    }
  }
);
