import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  courseRatingPrivateComments,
  courseRatingPublications,
  courseRatings,
  courses,
  CourseStatus,
  enrollments,
  UserRole,
  users,
} from "~/db/schema";
import { createTestDb, seedBaseData } from "~/test/setup";
import {
  getAdminFeedbackInbox,
  getInstructorFeedbackInbox,
} from "./courseAudienceFeedbackService";
import {
  getCourseRatingSummaries,
  getInstructorCourseFeedback,
  getOwnCourseFeedback,
  getPublicCourseFeedback,
  getPublicFeedbackForModeration,
  getPublicFeedbackReplies,
  getUserCourseRating,
  hidePublicFeedback,
  hidePublicFeedbackReply,
  postPublicFeedbackReply,
  saveCourseFeedback,
  saveCourseRating,
} from "./courseRatingService";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

describe("course ratings", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  it("updates one rating per student and averages ratings for the requested courses", () => {
    const secondStudent = testDb
      .insert(users)
      .values({
        name: "Second Student",
        email: "second@example.com",
        role: base.user.role,
      })
      .returning()
      .get();
    testDb
      .insert(enrollments)
      .values([
        { userId: base.user.id, courseId: base.course.id },
        { userId: secondStudent.id, courseId: base.course.id },
      ])
      .run();

    expect(getUserCourseRating(base.user.id, base.course.id)).toBeNull();
    expect(getCourseRatingSummaries([base.course.id]).has(base.course.id)).toBe(
      false
    );
    expect(getCourseRatingSummaries([]).size).toBe(0);
    expect(saveCourseRating(base.user.id, base.course.id, 5)).toBe(true);
    expect(saveCourseRating(secondStudent.id, base.course.id, 2)).toBe(true);
    expect(
      getCourseRatingSummaries([base.course.id]).get(base.course.id)
    ).toEqual({
      average: 3.5,
      count: 2,
    });
    expect(saveCourseRating(base.user.id, base.course.id, 4)).toBe(true);
    expect(getUserCourseRating(base.user.id, base.course.id)).toBe(4);
    expect(
      getCourseRatingSummaries([base.course.id]).get(base.course.id)
    ).toEqual({
      average: 3,
      count: 2,
    });
  });

  it("requires a student enrolled in a published course and rejects its instructor", () => {
    expect(saveCourseRating(base.user.id, base.course.id, 5)).toBe(false);
    testDb
      .insert(enrollments)
      .values([
        { userId: base.user.id, courseId: base.course.id },
        { userId: base.instructor.id, courseId: base.course.id },
      ])
      .run();
    expect(saveCourseRating(base.instructor.id, base.course.id, 5)).toBe(false);
    testDb
      .update(courses)
      .set({ status: CourseStatus.Archived })
      .where(eq(courses.id, base.course.id))
      .run();
    expect(saveCourseRating(base.user.id, base.course.id, 5)).toBe(false);
    expect(getCourseRatingSummaries([base.course.id]).size).toBe(0);
  });

  it("rejects out-of-range and fractional ratings at the database boundary", () => {
    for (const rating of [0, 6, 2.5]) {
      expect(() =>
        testDb
          .insert(courseRatings)
          .values({ courseId: base.course.id, userId: base.user.id, rating })
          .run()
      ).toThrow();
    }
  });

  it("removes ratings when a course is deleted", () => {
    testDb
      .insert(courseRatings)
      .values({ courseId: base.course.id, userId: base.user.id, rating: 3 })
      .run();
    testDb.delete(courses).where(eq(courses.id, base.course.id)).run();
    expect(testDb.select().from(courseRatings).all()).toEqual([]);
  });
});

describe("course rating comments", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
    testDb
      .insert(enrollments)
      .values({ userId: base.user.id, courseId: base.course.id })
      .run();
  });

  const post = () => ({
    rating: 5,
    publicComment: { action: "save", body: "Public **feedback**" } as const,
    privateComment: { action: "save", body: "Instructor eyes only" } as const,
    recipientId: base.instructor.id,
  });

  function addUser(role: UserRole, name: string) {
    return testDb
      .insert(users)
      .values({ role, name, email: `${name}@example.test` })
      .returning()
      .get();
  }

  it("requires confirmed first stars and makes a star-only submission anonymous by default", () => {
    const { publicComment } = post();
    expect(
      saveCourseFeedback(base.user.id, base.course.id, { publicComment })
    ).toMatchObject({ ok: false, field: "rating" });
    expect(
      getOwnCourseFeedback(base.user.id, base.course.id).rating
    ).toBeNull();
    expect(
      saveCourseFeedback(base.user.id, base.course.id, { rating: 3 })
    ).toEqual({ ok: true, saved: ["stars"] });
    expect(
      getPublicCourseFeedback(base.course.id, 1, base.user.id).entries
    ).toEqual([
      {
        id: expect.any(String),
        rating: 3,
        body: null,
        authorName: null,
        audience: "site",
      },
    ]);
  });

  it("supports named star-only ratings and combined or independently selected comments", () => {
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        rating: 4,
        showName: true,
      }).ok
    ).toBe(true);
    expect(
      getPublicCourseFeedback(base.course.id, 1, base.user.id).entries[0]
        .authorName
    ).toBe(base.user.name);
    const { privateComment, recipientId, publicComment } = post();
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        privateComment,
        recipientId,
      })
    ).toEqual({ ok: true, saved: ["private"] });
    expect(
      getPublicCourseFeedback(base.course.id, 1, base.user.id).entries[0].body
    ).toBeNull();
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        publicComment,
        privateComment,
        recipientId,
        showName: false,
      }).ok
    ).toBe(true);
    expect(
      getPublicCourseFeedback(base.course.id, 1, base.user.id).entries[0]
    ).toMatchObject({ rating: 4, body: publicComment.body, authorName: null });
    expect(
      getInstructorCourseFeedback(base.course.id, base.instructor.id)
        ?.comments[0]
    ).toMatchObject({ body: privateComment.body, authorName: base.user.name });
  });

  it("keeps a legacy rating aggregate-only until the author explicitly publishes", () => {
    testDb
      .insert(courseRatings)
      .values({ userId: base.user.id, courseId: base.course.id, rating: 2 })
      .run();
    const { privateComment, recipientId, publicComment } = post();
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        privateComment,
        recipientId,
      }).ok
    ).toBe(true);
    expect(
      getPublicCourseFeedback(base.course.id, 1, base.user.id).entries
    ).toEqual([]);
    expect(
      getCourseRatingSummaries([base.course.id]).get(base.course.id)
    ).toEqual({ average: 2, count: 1 });
    expect(
      saveCourseFeedback(base.user.id, base.course.id, { publicComment }).ok
    ).toBe(true);
    expect(
      getPublicCourseFeedback(base.course.id, 1, base.user.id).entries[0]
    ).toMatchObject({ rating: 2, body: publicComment.body, authorName: null });
  });

  it("preserves prior comments on a blank update and permits explicit withdrawal after unenrollment", () => {
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        ...post(),
        showName: true,
      }).ok
    ).toBe(true);
    const blank = { action: "save", body: "\r\n  " } as const;
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        publicComment: blank,
        privateComment: blank,
      })
    ).toEqual({ ok: true, saved: [] });
    expect(getOwnCourseFeedback(base.user.id, base.course.id)).toMatchObject({
      publicEntry: { body: post().publicComment.body },
      privateComment: { body: post().privateComment.body },
    });
    testDb.delete(enrollments).run();
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        publicComment: post().publicComment,
      })
    ).toMatchObject({ ok: false, status: 403 });
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        publicComment: { action: "remove" },
      })
    ).toEqual({ ok: true, saved: ["public"] });
    expect(
      getOwnCourseFeedback(base.user.id, base.course.id).privateComment
    ).not.toBeNull();
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        privateComment: { action: "remove" },
      })
    ).toEqual({ ok: true, saved: ["private"] });
    expect(getOwnCourseFeedback(base.user.id, base.course.id)).toMatchObject({
      rating: 5,
      publicEntry: { body: null, showName: true },
      privateComment: null,
    });
  });

  it("handles repeated submissions without duplicating or reordering entries and cascades deletion", () => {
    expect(saveCourseFeedback(base.user.id, base.course.id, post()).ok).toBe(
      true
    );
    const before = getPublicCourseFeedback(base.course.id, 1, base.user.id);
    const privateBefore = getInstructorCourseFeedback(
      base.course.id,
      base.instructor.id
    );
    expect(saveCourseFeedback(base.user.id, base.course.id, post()).ok).toBe(
      true
    );
    expect(getPublicCourseFeedback(base.course.id, 1, base.user.id)).toEqual(
      before
    );
    expect(
      getInstructorCourseFeedback(base.course.id, base.instructor.id)
    ).toEqual(privateBefore);
    testDb.delete(courseRatings).run();
    expect(testDb.select().from(courseRatingPublications).all()).toEqual([]);
    expect(testDb.select().from(courseRatingPrivateComments).all()).toEqual([]);
  });

  it("restricts private access and keeps changes atomic if the instructor changed", () => {
    const otherInstructor = addUser(UserRole.Instructor, "OtherInstructor");
    const admin = addUser(UserRole.Admin, "Admin");
    const otherStudent = addUser(UserRole.Student, "OtherStudent");
    expect(saveCourseFeedback(base.user.id, base.course.id, post()).ok).toBe(
      true
    );
    expect(getInstructorCourseFeedback(base.course.id, admin.id)).toBeNull();
    expect(
      getInstructorCourseFeedback(base.course.id, otherInstructor.id)
    ).toBeNull();
    expect(
      getOwnCourseFeedback(otherStudent.id, base.course.id).privateComment
    ).toBeNull();
    testDb.update(courses).set({ instructorId: otherInstructor.id }).run();
    expect(
      getInstructorCourseFeedback(base.course.id, base.instructor.id)
    ).toBeNull();
    expect(
      getInstructorCourseFeedback(base.course.id, otherInstructor.id)?.comments
    ).toEqual([]);
    expect(
      saveCourseFeedback(base.user.id, base.course.id, { ...post(), rating: 1 })
    ).toMatchObject({ ok: false, status: 409, field: "privateComment" });
    expect(getOwnCourseFeedback(base.user.id, base.course.id)).toMatchObject({
      rating: 5,
      privateComment: { instructorId: base.instructor.id },
    });
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        privateComment: post().privateComment,
        recipientId: otherInstructor.id,
      }).ok
    ).toBe(true);
    expect(
      getInstructorCourseFeedback(base.course.id, otherInstructor.id)
        ?.comments[0].body
    ).toBe(post().privateComment.body);
  });

  it("keeps hidden entries in the average after author edits", () => {
    const admin = addUser(UserRole.Admin, "Admin");
    expect(saveCourseFeedback(base.user.id, base.course.id, post()).ok).toBe(
      true
    );
    const { id } = getPublicCourseFeedback(base.course.id, 1, base.user.id)
      .entries[0];
    expect(
      getPublicFeedbackForModeration(base.course.id, base.instructor.id)
    ).toBeNull();
    const unrelated = addUser(UserRole.Instructor, "UnrelatedInstructor");
    expect(hidePublicFeedback(base.course.id, id, unrelated.id)).toBe(false);
    expect(hidePublicFeedback(base.course.id, id, admin.id)).toBe(true);
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        rating: 3,
        showName: true,
      }).ok
    ).toBe(true);
    expect(
      getPublicCourseFeedback(base.course.id, 1, base.user.id).entries
    ).toEqual([]);
    expect(
      getCourseRatingSummaries([base.course.id]).get(base.course.id)
    ).toEqual({ average: 3, count: 1 });
    expect(
      getPublicFeedbackForModeration(base.course.id, admin.id)?.entries
    ).toEqual([
      {
        id,
        rating: 3,
        authorName: base.user.name,
        body: post().publicComment.body,
        hidden: true,
      },
    ]);
  });

  it("publishes staff replies only on visible student comments and scopes moderation to the course", () => {
    const { id: courseId } = base.course;
    const admin = addUser(UserRole.Admin, "ReplyAdmin");
    const outsider = addUser(UserRole.Instructor, "OtherCourseInstructor");
    expect(saveCourseFeedback(base.user.id, courseId, { rating: 5 }).ok).toBe(
      true
    );
    const { id } = getPublicCourseFeedback(courseId, 1, base.user.id)
      .entries[0];
    expect(
      postPublicFeedbackReply(courseId, id, admin.id, "No comment yet")
    ).toBe(404);
    expect(
      saveCourseFeedback(base.user.id, courseId, {
        publicComment: post().publicComment,
      }).ok
    ).toBe(true);
    expect(
      postPublicFeedbackReply(courseId, id, outsider.id, "Other instructor")
    ).toBe(403);
    expect(postPublicFeedbackReply(courseId, id, base.user.id, "Student")).toBe(
      403
    );
    expect(postPublicFeedbackReply(courseId, id, admin.id, "   ")).toBe(400);
    expect(
      postPublicFeedbackReply(courseId, id, admin.id, "**Admin reply**")
    ).toBe(200);
    expect(
      postPublicFeedbackReply(
        courseId,
        id,
        base.instructor.id,
        "Instructor reply"
      )
    ).toBe(200);
    const replies = getPublicFeedbackReplies(courseId, [id], base.user.id);
    expect(replies).toEqual(
      expect.arrayContaining([
        {
          id: expect.any(String),
          publicationId: id,
          name: admin.name,
          role: UserRole.Admin,
          body: "**Admin reply**",
        },
        {
          id: expect.any(String),
          publicationId: id,
          name: base.instructor.name,
          role: UserRole.Instructor,
          body: "Instructor reply",
        },
      ])
    );
    const adminReply = replies.find((reply) => reply.role === UserRole.Admin)!;
    expect(hidePublicFeedbackReply(courseId, adminReply.id, outsider.id)).toBe(
      false
    );
    expect(
      hidePublicFeedbackReply(courseId, adminReply.id, base.instructor.id)
    ).toBe(true);
    expect(getPublicFeedbackReplies(courseId, [id], base.user.id)).toHaveLength(
      1
    );
    expect(hidePublicFeedback(courseId, id, base.instructor.id)).toBe(true);
    expect(getPublicFeedbackReplies(courseId, [id], base.user.id)).toEqual([]);
    expect(
      postPublicFeedbackReply(courseId, id, admin.id, "Hidden parent")
    ).toBe(404);
    expect(getCourseRatingSummaries([courseId]).get(courseId)).toEqual({
      average: 5,
      count: 1,
    });
  });

  it("withdraws replies from public view when the student removes the parent comment", () => {
    const { id: courseId } = base.course;
    expect(saveCourseFeedback(base.user.id, courseId, post()).ok).toBe(true);
    const { id } = getPublicCourseFeedback(courseId, 1, base.user.id)
      .entries[0];
    expect(
      postPublicFeedbackReply(courseId, id, base.instructor.id, "Old reply")
    ).toBe(200);
    expect(
      saveCourseFeedback(base.user.id, courseId, {
        publicComment: { action: "remove" },
      }).ok
    ).toBe(true);
    expect(getPublicFeedbackReplies(courseId, [id], base.user.id)).toEqual([]);
    expect(
      saveCourseFeedback(base.user.id, courseId, {
        publicComment: { action: "save", body: "New comment" },
      }).ok
    ).toBe(true);
    expect(getPublicFeedbackReplies(courseId, [id], base.user.id)).toEqual([]);
  });

  it("can move a comment between shared audiences and private inboxes without leaking text or past replies", () => {
    const { id: courseId } = base.course;
    const admin = addUser(UserRole.Admin, "AudienceAdmin");
    const visitor = addUser(UserRole.Student, "UnenrolledVisitor");
    expect(
      saveCourseFeedback(base.user.id, courseId, {
        ...post(),
        commentAudience: "enrolled",
      }).ok
    ).toBe(true);
    const [entry] = getPublicCourseFeedback(courseId, 1, base.user.id).entries;
    expect(entry.audience).toBe("enrolled");
    expect(getPublicCourseFeedback(courseId, 1, null).entries).toEqual([]);
    expect(getPublicCourseFeedback(courseId, 1, visitor.id).entries).toEqual([
      {
        id: entry.id,
        rating: 5,
        authorName: null,
        audience: "site",
        body: null,
      },
    ]);
    expect(
      postPublicFeedbackReply(
        courseId,
        entry.id,
        base.instructor.id,
        "Enrolled thread reply"
      )
    ).toBe(200);
    expect(getPublicFeedbackReplies(courseId, [entry.id], visitor.id)).toEqual(
      []
    );
    expect(
      saveCourseFeedback(base.user.id, courseId, {
        publicComment: { action: "save", body: "Admin-only report" },
        commentAudience: "admins",
      })
    ).toEqual({ ok: true, saved: ["restricted"] });
    expect(
      getPublicCourseFeedback(courseId, 1, admin.id).entries[0].body
    ).toBeNull();
    expect(
      getPublicFeedbackForModeration(courseId, admin.id)?.entries[0].body
    ).toBeNull();
    expect(
      getPublicFeedbackReplies(courseId, [entry.id], base.user.id)
    ).toEqual([]);
    expect(getAdminFeedbackInbox(base.instructor.id)).toBeNull();
    expect(getInstructorFeedbackInbox(courseId, base.instructor.id)).toEqual(
      []
    );
    expect(getAdminFeedbackInbox(admin.id)).toMatchObject([
      { body: "Admin-only report" },
    ]);
    expect(getOwnCourseFeedback(base.user.id, courseId)).toMatchObject({
      rating: 5,
      commentAudience: "admins",
      restrictedComment: { body: "Admin-only report" },
    });
    expect(
      saveCourseFeedback(base.user.id, courseId, {
        publicComment: { action: "save", body: "Instructor only" },
        commentAudience: "instructor",
        recipientId: admin.id,
      })
    ).toMatchObject({ ok: false, status: 409, field: "publicComment" });
    expect(getAdminFeedbackInbox(admin.id)).toMatchObject([
      { body: "Admin-only report" },
    ]);
    expect(
      saveCourseFeedback(base.user.id, courseId, {
        publicComment: { action: "save", body: "Site-visible update" },
        commentAudience: "site",
      })
    ).toEqual({ ok: true, saved: ["public"] });
    expect(getAdminFeedbackInbox(admin.id)).toEqual([]);
    expect(
      getPublicCourseFeedback(courseId, 1, visitor.id).entries[0].body
    ).toBe("Site-visible update");
    expect(getPublicFeedbackReplies(courseId, [entry.id], visitor.id)).toEqual(
      []
    );
    expect(getCourseRatingSummaries([courseId]).get(courseId)).toEqual({
      average: 5,
      count: 1,
    });
  });

  it("validates Unicode length and preserves normalized Markdown independently in each field", () => {
    const body = "🦄".repeat(4997) + " \r\n ";
    const comment = { action: "save", body } as const;
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        ...post(),
        publicComment: comment,
        privateComment: comment,
      }).ok
    ).toBe(true);
    expect(
      getOwnCourseFeedback(base.user.id, base.course.id).privateComment?.body
    ).toBe(body.replace("\r\n", "\n"));
    expect(
      saveCourseFeedback(base.user.id, base.course.id, {
        rating: 1,
        publicComment: { action: "save", body: body + "x" },
      })
    ).toMatchObject({ ok: false, field: "publicComment" });
    expect(getOwnCourseFeedback(base.user.id, base.course.id).rating).toBe(5);
  });

  it("paginates newest first and keeps identity out of anonymous public records", () => {
    for (let index = 1; index <= 11; index++) {
      const student = addUser(UserRole.Student, `Student${index}`);
      testDb
        .insert(enrollments)
        .values({ userId: student.id, courseId: base.course.id })
        .run();
      expect(
        saveCourseFeedback(student.id, base.course.id, {
          rating: 5,
          publicComment: { action: "save", body: `Comment ${index}` },
        }).ok
      ).toBe(true);
      testDb
        .update(courseRatingPublications)
        .set({ publishedAt: index })
        .where(eq(courseRatingPublications.userId, student.id))
        .run();
    }
    const first = getPublicCourseFeedback(base.course.id, 1, base.user.id);
    expect(first.entries).toHaveLength(10);
    expect(first.entries[0].body).toBe("Comment 11");
    expect(first.hasNext).toBe(true);
    expect(
      first.entries.every(
        (entry) => entry.authorName === null && !("userId" in entry)
      )
    ).toBe(true);
    expect(getPublicCourseFeedback(base.course.id, 2, base.user.id)).toEqual({
      hasNext: false,
      entries: [
        {
          id: expect.any(String),
          body: "Comment 1",
          authorName: null,
          rating: 5,
          audience: "site",
        },
      ],
    });
  });
});
