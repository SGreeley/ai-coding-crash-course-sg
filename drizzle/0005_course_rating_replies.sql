CREATE TABLE `course_rating_replies` (
	`id` text PRIMARY KEY NOT NULL,
	`publication_id` text NOT NULL,
	`author_id` integer NOT NULL,
	`author_role` text NOT NULL,
	`body` text NOT NULL,
	`posted_at` integer NOT NULL,
	`hidden_at` integer,
	FOREIGN KEY (`publication_id`) REFERENCES `course_rating_publications`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "course_rating_reply_staff" CHECK("course_rating_replies"."author_role" in ('admin', 'instructor'))
);
--> statement-breakpoint
CREATE INDEX `course_rating_replies_order` ON `course_rating_replies` (`publication_id`,`posted_at`,`id`);