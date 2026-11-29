CREATE TABLE `course_rating_private_comments` (
	`course_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`instructor_id` integer NOT NULL,
	`body` text NOT NULL,
	`sent_at` integer NOT NULL,
	PRIMARY KEY(`course_id`, `user_id`),
	FOREIGN KEY (`instructor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`course_id`,`user_id`) REFERENCES `course_ratings`(`course_id`,`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `course_rating_private_recipient` ON `course_rating_private_comments` (`course_id`,`instructor_id`);--> statement-breakpoint
CREATE TABLE `course_rating_publications` (
	`course_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`id` text NOT NULL,
	`body` text,
	`show_name` integer DEFAULT false NOT NULL,
	`published_at` integer NOT NULL,
	`hidden_at` integer,
	PRIMARY KEY(`course_id`, `user_id`),
	FOREIGN KEY (`course_id`,`user_id`) REFERENCES `course_ratings`(`course_id`,`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `course_rating_publications_order` ON `course_rating_publications` (`course_id`,`published_at`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `course_rating_publications_id_unique` ON `course_rating_publications` (`id`);