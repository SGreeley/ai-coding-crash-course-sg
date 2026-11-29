import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  courses,
  CourseStatus,
  enrollments,
  users,
  UserRole,
} from "~/db/schema";
import { setCurrentUserId } from "~/lib/session";
import { createTestDb, seedBaseData } from "~/test/setup";
import { loader as loadEditor } from "./api.course-rating-editor";
import {
  action as saveFeedback,
  headers as courseHeaders,
  loader as loadCourse,
} from "./courses.$slug";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;
let otherStudentId: number;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

async function courseRequest(
  userId: number | null,
  { form, editor = false }: { form?: URLSearchParams; editor?: boolean } = {}
) {
  const url = new URL(
    `/courses/${base.course.slug}${editor ? "/rating-editor" : ""}`,
    "http://localhost"
  );
  const headers = new Headers();
  if (userId !== null) {
    const cookie = await setCurrentUserId(new Request(url), userId);
    headers.set("Cookie", cookie.split(";")[0]);
  }

  return {
    params: { slug: base.course.slug },
    request: new Request(url, {
      method: form ? "POST" : "GET",
      headers,
      body: form,
    }),
    url,
  };
}

const save = async (userId: number | null, form: Record<string, string>) =>
  saveFeedback(
    (await courseRequest(userId, {
      form: new URLSearchParams(form),
    })) as Parameters<typeof saveFeedback>[0]
  );

const editor = async (userId: number | null) =>
  loadEditor(
    (await courseRequest(userId, { editor: true })) as Parameters<
      typeof loadEditor
    >[0]
  );

const overview = async (userId: number | null) =>
  loadCourse((await courseRequest(userId)) as Parameters<typeof loadCourse>[0]);

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
  otherStudentId = testDb
    .insert(users)
    .values({
      name: "Another student",
      email: "another-student@example.test",
      role: base.user.role,
    })
    .returning()
    .get().id;
  testDb
    .insert(enrollments)
    .values([
      { userId: base.user.id, courseId: base.course.id },
      { userId: otherStudentId, courseId: base.course.id },
    ])
    .run();
});

describe("course feedback overview and editor routes", () => {
  it("filters discussion messages and replies by audience before serializing the overview", async () => {
    const unenrolled = testDb
      .insert(users)
      .values({
        name: "Not enrolled",
        email: "course-visitor@example.test",
        role: UserRole.Student,
      })
      .returning()
      .get();
    const send = {
      intent: "course-comment",
      audience: "site",
      body: "Visible to everybody signed in",
    };

    await expect(save(null, send)).resolves.toMatchObject({
      init: { status: 401 },
    });
    await expect(save(unenrolled.id, send)).resolves.toMatchObject({
      init: { status: 403 },
    });
    await expect(save(base.user.id, send)).resolves.toMatchObject({
      data: { message: "Your comment was posted." },
    });
    await expect(
      save(base.user.id, {
        ...send,
        audience: "enrolled",
        body: "Enrolled discussion",
      })
    ).resolves.toMatchObject({ data: { message: "Your comment was posted." } });
    await expect(
      save(unenrolled.id, {
        ...send,
        audience: "admins",
        body: "Admins investigate this report",
      })
    ).resolves.toMatchObject({
      data: { message: "Your comment was sent privately to site admins." },
    });
    await expect(
      save(base.user.id, {
        ...send,
        audience: "instructor",
        recipientId: String(otherStudentId),
        body: "Stale instructor",
      })
    ).resolves.toMatchObject({ init: { status: 409 } });
    await expect(
      save(base.user.id, {
        ...send,
        audience: "instructor",
        recipientId: String(base.instructor.id),
        body: "Private instructor message",
      })
    ).resolves.toMatchObject({
      data: {
        message: "Your comment was sent privately to the assigned instructor.",
      },
    });

    const enrolled = (await overview(otherStudentId)).audienceThreads.find(
      (thread) => thread.audience === "enrolled"
    )!;
    const reply = { ...send, parentId: enrolled.id, body: "Enrolled reply" };
    await expect(save(otherStudentId, reply)).resolves.toMatchObject({
      init: { status: 400 },
    });
    await expect(
      save(otherStudentId, { ...reply, audience: "enrolled" })
    ).resolves.toMatchObject({ data: { message: "Your reply was posted." } });
    const discussion = (await overview(base.instructor.id)).audienceThreads;
    expect(discussion).toHaveLength(2);
    expect(discussion.find(({ id }) => id === enrolled.id)?.replies).toEqual([
      expect.objectContaining({ body: "Enrolled reply" }),
    ]);
    expect((await overview(null)).audienceThreads).toEqual([]);
    expect((await overview(unenrolled.id)).audienceThreads).toEqual([
      expect.objectContaining({ body: send.body, replies: [] }),
    ]);
    for (const viewer of [
      null,
      unenrolled.id,
      otherStudentId,
      base.instructor.id,
    ]) {
      const response = JSON.stringify(await overview(viewer));
      expect(response).not.toContain("Admins investigate this report");
      expect(response).not.toContain("Private instructor message");
    }
    expect(courseHeaders()).toEqual({
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
    });

    const hide = { intent: "hide-course-comment", feedbackId: enrolled.id };
    await expect(save(base.user.id, hide)).resolves.toMatchObject({
      init: { status: 403 },
    });
    await expect(save(base.instructor.id, hide)).resolves.toMatchObject({
      data: { message: expect.stringContaining("was hidden") },
    });
    expect((await overview(otherStudentId)).audienceThreads).toHaveLength(1);
  });

  it("publishes named staff replies through the course action and enforces its role checks", async () => {
    await save(base.user.id, {
      rating: "4",
      publicAction: "save",
      publicComment: "Helpful course",
    });
    const { id } = (await overview(otherStudentId)).publicFeedback.entries[0];
    const reply = {
      intent: "reply",
      feedbackId: id,
      reply: "Thanks for the feedback.",
    };
    const admin = testDb
      .insert(users)
      .values({
        name: "Test Admin",
        email: "reply-admin@example.test",
        role: UserRole.Admin,
      })
      .returning()
      .get();
    await expect(save(null, reply)).resolves.toMatchObject({
      init: { status: 401 },
    });
    await expect(save(otherStudentId, reply)).resolves.toMatchObject({
      init: { status: 403 },
    });
    await expect(save(base.instructor.id, reply)).resolves.toMatchObject({
      data: { message: expect.stringContaining("was posted") },
    });
    await expect(
      save(admin.id, { ...reply, reply: "A second reply." })
    ).resolves.toMatchObject({
      data: { message: expect.stringContaining("was posted") },
    });
    const publicCourse = await overview(otherStudentId);
    expect(publicCourse.staffFeedbackRole).toBeNull();
    expect(publicCourse.publicReplies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: base.instructor.name,
          role: UserRole.Instructor,
          body: reply.reply,
        }),
        expect.objectContaining({
          name: admin.name,
          role: UserRole.Admin,
          body: "A second reply.",
        }),
      ])
    );
    const { id: adminReplyId } = publicCourse.publicReplies.find(
      (item) => item.role === UserRole.Admin
    )!;
    const hide = { intent: "hide-reply", feedbackId: adminReplyId };
    await expect(save(base.user.id, hide)).resolves.toMatchObject({
      init: { status: 403 },
    });
    await expect(save(base.instructor.id, hide)).resolves.toMatchObject({
      data: { message: expect.stringContaining("was hidden") },
    });
    expect((await overview(otherStudentId)).publicReplies).toHaveLength(1);
    expect((await overview(null)).publicReplies).toHaveLength(0);
  });

  it("keeps the anonymous author and private comment out of the course response", async () => {
    await expect(
      save(base.user.id, {
        rating: "5",
        publicAction: "save",
        publicComment: "Public course feedback",
        privateAction: "save",
        privateComment: "Only my instructor should read this",
        recipientId: String(base.instructor.id),
        showName: "false",
      })
    ).resolves.toMatchObject({
      data: { saved: ["stars", "public", "attribution", "private"] },
    });

    for (const userId of [base.user.id, otherStudentId]) {
      const response = await overview(userId);
      expect(response.publicFeedback.entries).toMatchObject([
        {
          id: expect.any(String),
          rating: 5,
          authorName: null,
          body: "Public course feedback",
        },
      ]);
      expect(JSON.stringify(response)).not.toContain("Only my instructor");
      expect(JSON.stringify(response.publicFeedback)).not.toContain(
        base.user.name
      );
    }
    expect(JSON.stringify(await overview(null))).not.toContain(
      "Public course feedback"
    );

    await expect(editor(null)).resolves.toMatchObject({
      init: { status: 401 },
    });
    await expect(editor(base.instructor.id)).resolves.toMatchObject({
      init: { status: 403 },
    });
    await expect(editor(otherStudentId)).resolves.toMatchObject({
      data: { feedback: { rating: null, privateComment: null } },
    });
    const own = await editor(base.user.id);
    expect(own.data).toMatchObject({
      feedback: {
        rating: 5,
        privateComment: { body: "Only my instructor should read this" },
      },
    });
    expect(new Headers(own.init?.headers).get("Cache-Control")).toBe(
      "private, no-store"
    );
  });

  it("checks identity and the confirmed instructor on a selective update", async () => {
    const input = {
      privateAction: "save",
      privateComment: "Private note",
      recipientId: String(base.instructor.id),
    };
    await expect(save(null, input)).resolves.toMatchObject({
      init: { status: 401 },
    });
    await expect(save(base.user.id, input)).resolves.toMatchObject({
      init: { status: 400 },
      data: { field: "rating" },
    });
    await save(base.user.id, { rating: "3" });

    await expect(
      save(base.user.id, { ...input, recipientId: String(otherStudentId) })
    ).resolves.toMatchObject({
      init: { status: 409 },
      data: { field: "privateComment", conflict: true },
    });
    await expect(save(base.user.id, input)).resolves.toMatchObject({
      data: { saved: ["private"] },
    });
    const response = await overview(null);
    expect(response.ratingSummary).toEqual({ average: 3, count: 1 });
    expect(
      (await overview(otherStudentId)).publicFeedback.entries
    ).toMatchObject([{ rating: 3, body: null }]);
  });

  it("leaves a saved student's comments removable after archiving", async () => {
    await save(base.user.id, {
      rating: "4",
      privateAction: "save",
      privateComment: "Withdrawal test",
      recipientId: String(base.instructor.id),
    });
    testDb
      .update(courses)
      .set({ status: CourseStatus.Archived })
      .where(eq(courses.id, base.course.id))
      .run();

    await expect(editor(base.user.id)).resolves.toMatchObject({
      data: {
        canRate: false,
        feedback: { privateComment: { body: "Withdrawal test" } },
      },
    });
    await expect(editor(otherStudentId)).resolves.toMatchObject({
      init: { status: 403 },
    });
    await expect(
      save(base.user.id, { privateAction: "remove" })
    ).resolves.toMatchObject({
      data: { saved: ["private"] },
    });
    await expect(editor(base.user.id)).resolves.toMatchObject({
      data: { canRate: false, feedback: { rating: 4, privateComment: null } },
    });
  });
});
