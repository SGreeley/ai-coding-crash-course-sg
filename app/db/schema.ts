import { sql } from "drizzle-orm";
import { type AnySQLiteColumn, check, foreignKey, index, primaryKey, sqliteTable, text, integer, real, unique, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { CourseFeedbackAudience } from "~/lib/course-feedback";

export enum UserRole {
  Student = "student",
  Instructor = "instructor",
  Admin = "admin",
}

export enum CourseStatus {
  Draft = "draft",
  Published = "published",
  Archived = "archived",
}

export enum LessonProgressStatus {
  NotStarted = "not_started",
  InProgress = "in_progress",
  Completed = "completed",
}

export enum QuestionType {
  MultipleChoice = "multiple_choice",
  TrueFalse = "true_false",
}

export enum TeamMemberRole {
  Admin = "admin",
  Member = "member",
}

// ─── Tables ───

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  role: text("role").notNull().$type<UserRole>(),
  avatarUrl: text("avatar_url"),
  bio: text("bio"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
});

export const courses = sqliteTable("courses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description").notNull(),
  notes: text("notes"),
  // New writes require Markdown. Older courses may still have no sales copy.
  salesCopy: text("sales_copy"),
  instructorId: integer("instructor_id")
    .notNull()
    .references(() => users.id),
  categoryId: integer("category_id")
    .notNull()
    .references(() => categories.id),
  status: text("status").notNull().$type<CourseStatus>(),
  coverImageUrl: text("cover_image_url"),
  price: integer("price").notNull().default(0),
  pppEnabled: integer("ppp_enabled", { mode: "boolean" })
    .notNull()
    .default(true),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const courseRatings = sqliteTable(
  "course_ratings",
  {
    courseId: integer("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.courseId, table.userId] }),
    check("course_rating_stars", sql`${table.rating} in (1, 2, 3, 4, 5)`),
  ]
);

export const courseRatingPublications = sqliteTable(
  "course_rating_publications",
  {
    courseId: integer("course_id").notNull(),
    userId: integer("user_id").notNull(),
    id: text("id").notNull(),
    body: text("body"),
    audience: text("audience", { enum: ["site", "enrolled"] }).notNull().default("site"),
    showName: integer("show_name", { mode: "boolean" }).notNull().default(false),
    publishedAt: integer("published_at").notNull(),
    hiddenAt: integer("hidden_at"),
  },
  (table) => [
    primaryKey({ columns: [table.courseId, table.userId] }),
    unique().on(table.id),
    foreignKey({
      columns: [table.courseId, table.userId],
      foreignColumns: [courseRatings.courseId, courseRatings.userId],
    }).onDelete("cascade"),
    index("course_rating_publications_order").on(table.courseId, table.publishedAt, table.id),
  ]
);

export const courseRatingReplies = sqliteTable(
  "course_rating_replies",
  {
    id: text("id").primaryKey(),
    publicationId: text("publication_id").notNull().references(
      () => courseRatingPublications.id,
      { onDelete: "cascade" }
    ),
    authorId: integer("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    authorRole: text("author_role").notNull().$type<UserRole.Admin | UserRole.Instructor>(),
    body: text("body").notNull(),
    postedAt: integer("posted_at").notNull(),
    hiddenAt: integer("hidden_at"),
  },
  (table) => [
    index("course_rating_replies_order").on(table.publicationId, table.postedAt, table.id),
    check("course_rating_reply_staff", sql`${table.authorRole} in ('admin', 'instructor')`),
  ]
);

export const courseRatingPrivateComments = sqliteTable(
  "course_rating_private_comments",
  {
    courseId: integer("course_id").notNull(),
    userId: integer("user_id").notNull(),
    instructorId: integer("instructor_id").notNull().references(() => users.id),
    body: text("body").notNull(),
    sentAt: integer("sent_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.courseId, table.userId] }),
    foreignKey({
      columns: [table.courseId, table.userId],
      foreignColumns: [courseRatings.courseId, courseRatings.userId],
    }).onDelete("cascade"),
    index("course_rating_private_recipient").on(table.courseId, table.instructorId),
  ]
);

export const courseFeedbackMessages = sqliteTable(
  "course_feedback_messages",
  {
    id: text("id").primaryKey(),
    courseId: integer("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    authorId: integer("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    authorRole: text("author_role").notNull().$type<UserRole>(),
    parentId: text("parent_id").references((): AnySQLiteColumn => courseFeedbackMessages.id, { onDelete: "cascade" }),
    ratingUserId: integer("rating_user_id"),
    audience: text("audience").notNull().$type<CourseFeedbackAudience>(),
    instructorId: integer("instructor_id").references(() => users.id),
    reportedInstructorId: integer("reported_instructor_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    postedAt: integer("posted_at").notNull(),
    hiddenAt: integer("hidden_at"),
  },
  (table) => [
    foreignKey({ columns: [table.courseId, table.ratingUserId], foreignColumns: [courseRatings.courseId, courseRatings.userId] }).onDelete("cascade"),
    uniqueIndex("course_feedback_rating_comment").on(table.courseId, table.ratingUserId),
    index("course_feedback_audience").on(table.audience, table.courseId, table.postedAt),
    index("course_feedback_parent").on(table.parentId, table.postedAt),
    check("course_feedback_audience_values", sql`${table.audience} in ('site', 'enrolled', 'instructor', 'admins')`),
    check("course_feedback_instructor_recipient", sql`(${table.audience} = 'instructor') = (${table.instructorId} is not null)`),
    check("course_feedback_rating_audience", sql`${table.ratingUserId} is null or (${table.ratingUserId} = ${table.authorId} and ${table.parentId} is null and ${table.audience} in ('instructor', 'admins'))`),
  ]
);

export const modules = sqliteTable("modules", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  courseId: integer("course_id")
    .notNull()
    .references(() => courses.id),
  title: text("title").notNull(),
  position: integer("position").notNull(),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const lessons = sqliteTable("lessons", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  moduleId: integer("module_id")
    .notNull()
    .references(() => modules.id),
  title: text("title").notNull(),
  content: text("content"),
  videoUrl: text("video_url"),
  githubRepoUrl: text("github_repo_url"),
  position: integer("position").notNull(),
  durationMinutes: integer("duration_minutes"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const enrollments = sqliteTable("enrollments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  courseId: integer("course_id")
    .notNull()
    .references(() => courses.id),
  enrolledAt: text("enrolled_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  completedAt: text("completed_at"),
});

export const lessonProgress = sqliteTable("lesson_progress", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  lessonId: integer("lesson_id")
    .notNull()
    .references(() => lessons.id),
  status: text("status").notNull().$type<LessonProgressStatus>(),
  completedAt: text("completed_at"),
});

export const quizzes = sqliteTable("quizzes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  lessonId: integer("lesson_id")
    .notNull()
    .references(() => lessons.id),
  title: text("title").notNull(),
  passingScore: real("passing_score").notNull(),
});

export const quizQuestions = sqliteTable("quiz_questions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  quizId: integer("quiz_id")
    .notNull()
    .references(() => quizzes.id),
  questionText: text("question_text").notNull(),
  questionType: text("question_type").notNull().$type<QuestionType>(),
  position: integer("position").notNull(),
});

export const quizOptions = sqliteTable("quiz_options", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  questionId: integer("question_id")
    .notNull()
    .references(() => quizQuestions.id),
  optionText: text("option_text").notNull(),
  isCorrect: integer("is_correct", { mode: "boolean" }).notNull(),
});

export const quizAttempts = sqliteTable("quiz_attempts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  quizId: integer("quiz_id")
    .notNull()
    .references(() => quizzes.id),
  score: real("score").notNull(),
  passed: integer("passed", { mode: "boolean" }).notNull(),
  attemptedAt: text("attempted_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const quizAnswers = sqliteTable("quiz_answers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  attemptId: integer("attempt_id")
    .notNull()
    .references(() => quizAttempts.id),
  questionId: integer("question_id")
    .notNull()
    .references(() => quizQuestions.id),
  selectedOptionId: integer("selected_option_id")
    .notNull()
    .references(() => quizOptions.id),
});

export const purchases = sqliteTable("purchases", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  courseId: integer("course_id")
    .notNull()
    .references(() => courses.id),
  amountPaid: integer("amount_paid").notNull(),
  country: text("country"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const teams = sqliteTable("teams", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const teamMembers = sqliteTable("team_members", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  teamId: integer("team_id")
    .notNull()
    .references(() => teams.id),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  role: text("role").notNull().$type<TeamMemberRole>(),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const coupons = sqliteTable("coupons", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  teamId: integer("team_id")
    .notNull()
    .references(() => teams.id),
  courseId: integer("course_id")
    .notNull()
    .references(() => courses.id),
  code: text("code").notNull().unique(),
  purchaseId: integer("purchase_id")
    .notNull()
    .references(() => purchases.id),
  redeemedByUserId: integer("redeemed_by_user_id").references(() => users.id),
  redeemedAt: text("redeemed_at"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const comments = sqliteTable(
  "comments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    lessonId: integer("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    // Null for a top-level comment. Replies are one level deep only — a parent
    // must itself be top-level. Enforced in commentService.
    parentId: integer("parent_id").references(
      (): AnySQLiteColumn => comments.id,
      { onDelete: "cascade" }
    ),
    // Markdown, 1–5000 chars. Enforced in commentService, rendered by
    // renderComment (untrusted input — never renderMarkdown).
    body: text("body").notNull(),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
    // Null until the author edits. An explicit column rather than comparing
    // updatedAt to createdAt, which collide when both writes land in the same
    // millisecond.
    editedAt: text("edited_at"),
    // Soft delete. Deleted top-level comments keep their replies readable.
    deletedAt: text("deleted_at"),
  },
  (table) => [
    index("comments_lesson_idx").on(table.lessonId),
    index("comments_parent_idx").on(table.parentId),
  ]
);

export const videoWatchEvents = sqliteTable("video_watch_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  lessonId: integer("lesson_id")
    .notNull()
    .references(() => lessons.id),
  eventType: text("event_type").notNull(),
  positionSeconds: real("position_seconds").notNull(),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});
