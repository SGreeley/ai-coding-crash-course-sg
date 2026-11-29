import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { courses, CourseStatus, enrollments, users } from "~/db/schema";
import { setCurrentUserId } from "~/lib/session";
import { createTestDb, seedBaseData } from "~/test/setup";
import { loader as loadEditor } from "./api.course-rating-editor";
import { action as saveFeedback, loader as loadCourse } from "./courses.$slug";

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

    for (const userId of [null, base.user.id, otherStudentId]) {
      const response = await overview(userId);
      expect(response.publicFeedback.entries).toEqual([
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
    expect(response.publicFeedback.entries).toMatchObject([
      { rating: 3, body: null },
    ]);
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
