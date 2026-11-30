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
import { loader as loadAnalytics } from "./instructor.$courseId.analytics";
import { loader as loadRoster } from "./instructor.$courseId.students";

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

function enroll(userId: number, enrolledAt: string, courseId = base.course.id) {
  testDb.insert(enrollments).values({ userId, courseId, enrolledAt }).run();
}

async function requestCourseRoute(
  route: "analytics" | "students",
  userId: number | null,
  query: string,
  suffix = ""
) {
  const courseId = String(base.course.id);
  const url = new URL(
    `http://localhost/instructor/${courseId}/${route}${query}`
  );
  const requestUrl = new URL(`${url.pathname}${suffix}${url.search}`, url);
  const headers = new Headers();
  if (userId !== null) {
    const cookie = await setCurrentUserId(new Request(requestUrl), userId);
    headers.set("Cookie", cookie.split(";")[0]);
  }

  return {
    context: new RouterContextProvider(),
    params: { courseId },
    pattern: `/instructor/:courseId/${route}`,
    request: new Request(requestUrl, { headers }),
    url,
  };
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
