import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  courseFeedbackMessages,
  courseRatingPrivateComments,
  courseRatingPublications,
  courseRatings,
  courses,
  users,
  UserRole,
} from "~/db/schema";
import { setCurrentUserId } from "~/lib/session";
import { getCourseRatingSummaries } from "~/services/courseRatingService";
import { createTestDb, seedBaseData } from "~/test/setup";
import {
  action as moderate,
  loader as loadModeration,
} from "./admin.courses.$courseId.feedback";
import {
  headers as adminInboxHeaders,
  loader as loadAdminInbox,
} from "./admin.feedback";
import {
  headers as sentFeedbackHeaders,
  loader as loadSentFeedback,
} from "./feedback.sent";
import {
  headers as instructorHeaders,
  loader as loadPrivateFeedback,
} from "./instructor.$courseId.private-feedback";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;
let entryId: string;
let adminId: number;
let unrelatedInstructorId: number;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

function addUser(name: string, role: UserRole) {
  return testDb
    .insert(users)
    .values({ name, email: `${name}@example.com`, role })
    .returning()
    .get().id;
}

async function staffRequest(
  userId: number | null,
  path: string,
  form?: URLSearchParams
) {
  const url = new URL(path, "http://localhost");
  const headers = new Headers();
  if (userId !== null) {
    const cookie = await setCurrentUserId(new Request(url), userId);
    headers.set("Cookie", cookie.split(";")[0]);
  }
  return {
    params: { courseId: String(base.course.id) },
    request: new Request(url, {
      method: form ? "POST" : "GET",
      headers,
      body: form,
    }),
    url,
  };
}

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
  entryId = randomUUID();
  adminId = addUser("Admin", UserRole.Admin);
  unrelatedInstructorId = addUser("OtherInstructor", UserRole.Instructor);

  const ratingKey = { courseId: base.course.id, userId: base.user.id };
  testDb
    .insert(courseRatings)
    .values({ ...ratingKey, rating: 4 })
    .run();
  testDb
    .insert(courseRatingPublications)
    .values({
      ...ratingKey,
      id: entryId,
      body: "Public feedback",
      publishedAt: 1,
    })
    .run();
  testDb
    .insert(courseRatingPrivateComments)
    .values({
      ...ratingKey,
      instructorId: base.instructor.id,
      body: "Private feedback",
      sentAt: 2,
    })
    .run();
});

describe("course feedback staff routes", () => {
  it("isolates admin reports, instructor messages, and author sent history", async () => {
    const reportBody = "Please review this confidential issue.";
    const instructorBody = "Please add lesson notes.";
    const otherAuthorBody = "Separate request for assistance.";
    const otherStudent = addUser("OtherStudent", UserRole.Student);
    const common = {
      courseId: base.course.id,
      authorRole: UserRole.Student,
      postedAt: 3,
    };
    testDb
      .insert(courseFeedbackMessages)
      .values([
        {
          ...common,
          id: randomUUID(),
          authorId: base.user.id,
          audience: "admins",
          reportedInstructorId: base.instructor.id,
          body: reportBody,
        },
        {
          ...common,
          id: randomUUID(),
          authorId: base.user.id,
          audience: "instructor",
          instructorId: base.instructor.id,
          body: instructorBody,
        },
        {
          ...common,
          id: randomUUID(),
          authorId: otherStudent,
          audience: "admins",
          reportedInstructorId: base.instructor.id,
          body: otherAuthorBody,
        },
      ])
      .run();

    const getAdminInbox = async (userId: number | null) =>
      loadAdminInbox({
        ...(await staffRequest(userId, "/admin/feedback")),
        params: {},
      } as Parameters<typeof loadAdminInbox>[0]);
    await expect(getAdminInbox(null)).rejects.toMatchObject({
      init: { status: 401 },
    });
    for (const userId of [
      base.user.id,
      base.instructor.id,
      unrelatedInstructorId,
    ]) {
      await expect(getAdminInbox(userId)).rejects.toMatchObject({
        init: { status: 403 },
      });
    }
    const adminInbox = await getAdminInbox(adminId);
    expect(adminInbox.data.reports.map(({ body }) => body)).toEqual(
      expect.arrayContaining([reportBody, otherAuthorBody])
    );
    expect(JSON.stringify(adminInbox.data)).not.toContain(instructorBody);
    const instructorInbox = await loadPrivateFeedback(
      (await staffRequest(
        base.instructor.id,
        `/instructor/${base.course.id}/private-feedback`
      )) as Parameters<typeof loadPrivateFeedback>[0]
    );
    expect(instructorInbox.data.messages.map(({ body }) => body)).toEqual([
      instructorBody,
    ]);
    expect(JSON.stringify(instructorInbox.data)).not.toContain(reportBody);

    const getSent = async (userId: number | null) =>
      loadSentFeedback({
        ...(await staffRequest(userId, "/feedback/sent")),
        params: {},
      } as Parameters<typeof loadSentFeedback>[0]);
    await expect(getSent(null)).rejects.toMatchObject({
      init: { status: 401 },
    });
    const authorInbox = await getSent(base.user.id);
    expect(authorInbox.data.messages.map(({ body }) => body)).toEqual(
      expect.arrayContaining([reportBody, instructorBody])
    );
    expect(JSON.stringify(authorInbox.data)).not.toContain(otherAuthorBody);
    const otherInbox = await getSent(otherStudent);
    expect(JSON.stringify(otherInbox.data)).not.toContain(reportBody);
    expect(JSON.stringify(otherInbox.data)).not.toContain(instructorBody);

    for (const headers of [
      adminInbox.init?.headers,
      instructorInbox.init?.headers,
      authorInbox.init?.headers,
      adminInboxHeaders(),
      sentFeedbackHeaders(),
    ]) {
      expect(new Headers(headers).get("Cache-Control")).toBe(
        "private, no-store"
      );
    }

    testDb
      .update(users)
      .set({ role: UserRole.Admin })
      .where(eq(users.id, base.instructor.id))
      .run();
    expect((await getAdminInbox(base.instructor.id)).data.reports).toEqual([]);
    testDb
      .update(courses)
      .set({ instructorId: adminId })
      .where(eq(courses.id, base.course.id))
      .run();
    expect((await getAdminInbox(base.instructor.id)).data.reports).toEqual([]);
    expect((await getAdminInbox(adminId)).data.reports).toEqual([]);
  });

  it("sends the author's name and private text only to the assigned instructor with no-store", async () => {
    const path = `/instructor/${base.course.id}/private-feedback`;
    const get = async (userId: number | null) =>
      loadPrivateFeedback(
        (await staffRequest(userId, path)) as Parameters<
          typeof loadPrivateFeedback
        >[0]
      );

    await expect(get(null)).rejects.toMatchObject({ init: { status: 401 } });
    for (const userId of [base.user.id, unrelatedInstructorId, adminId]) {
      await expect(get(userId)).rejects.toMatchObject({
        init: { status: 403 },
      });
    }
    const response = await get(base.instructor.id);
    expect(response.data.comments).toEqual([
      {
        id: base.user.id,
        authorName: base.user.name,
        body: "Private feedback",
        sentAt: 2,
      },
    ]);
    expect(new Headers(response.init?.headers).get("Cache-Control")).toBe(
      "private, no-store"
    );
    expect(new Headers(instructorHeaders()).get("Cache-Control")).toBe(
      "private, no-store"
    );
  });

  it("limits moderation to admins and hides an entry without exposing private text or changing the average", async () => {
    const path = `/admin/courses/${base.course.id}/feedback`;
    const get = async (userId: number | null) =>
      loadModeration(
        (await staffRequest(userId, path)) as Parameters<
          typeof loadModeration
        >[0]
      );
    const hide = async (userId: number | null) =>
      moderate(
        (await staffRequest(
          userId,
          path,
          new URLSearchParams({ intent: "hide", entryId })
        )) as Parameters<typeof moderate>[0]
      );

    await expect(get(null)).rejects.toMatchObject({ init: { status: 401 } });
    await expect(hide(base.instructor.id)).rejects.toMatchObject({
      init: { status: 403 },
    });
    const before = await get(adminId);
    expect(before.data.entries).toMatchObject([
      { id: entryId, body: "Public feedback", authorName: null, hidden: false },
    ]);
    expect(JSON.stringify(before.data)).not.toContain("Private feedback");

    await expect(hide(adminId)).resolves.toEqual({ success: true });
    const after = await get(adminId);
    expect(after.data.entries).toMatchObject([{ id: entryId, hidden: true }]);
    expect(
      getCourseRatingSummaries([base.course.id]).get(base.course.id)
    ).toEqual({ average: 4, count: 1 });
  });
});
