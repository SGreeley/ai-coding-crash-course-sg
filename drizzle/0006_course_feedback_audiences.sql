CREATE TABLE `course_feedback_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`course_id` integer NOT NULL,
	`author_id` integer NOT NULL,
	`author_role` text NOT NULL,
	`parent_id` text,
	`rating_user_id` integer,
	`audience` text NOT NULL,
	`instructor_id` integer,
	`reported_instructor_id` integer,
	`body` text NOT NULL,
	`posted_at` integer NOT NULL,
	`hidden_at` integer,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `course_feedback_messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`instructor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reported_instructor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`course_id`,`rating_user_id`) REFERENCES `course_ratings`(`course_id`,`user_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "course_feedback_audience_values" CHECK("course_feedback_messages"."audience" in ('site', 'enrolled', 'instructor', 'admins')),
	CONSTRAINT "course_feedback_instructor_recipient" CHECK(("course_feedback_messages"."audience" = 'instructor') = ("course_feedback_messages"."instructor_id" is not null)),
	CONSTRAINT "course_feedback_rating_audience" CHECK("course_feedback_messages"."rating_user_id" is null or ("course_feedback_messages"."rating_user_id" = "course_feedback_messages"."author_id" and "course_feedback_messages"."parent_id" is null and "course_feedback_messages"."audience" in ('instructor', 'admins')))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `course_feedback_rating_comment` ON `course_feedback_messages` (`course_id`,`rating_user_id`);--> statement-breakpoint
CREATE INDEX `course_feedback_audience` ON `course_feedback_messages` (`audience`,`course_id`,`posted_at`);--> statement-breakpoint
CREATE INDEX `course_feedback_parent` ON `course_feedback_messages` (`parent_id`,`posted_at`);--> statement-breakpoint
ALTER TABLE `course_rating_publications` ADD `audience` text DEFAULT 'site' NOT NULL;