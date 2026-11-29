import { data } from "react-router";
import type { Route } from "./+types/api.course-rating-editor";
import { getCurrentUserId } from "~/lib/session";
import { getCourseBySlug } from "~/services/courseService";
import { getUserById } from "~/services/userService";
import {
  canRateCourse,
  getOwnCourseFeedback,
} from "~/services/courseRatingService";

export async function loader({ request, params }: Route.LoaderArgs) {
  const headers = { "Cache-Control": "private, no-store" };
  const userId = await getCurrentUserId(request);
  if (userId === null) {
    return data(
      { error: "Sign in to edit your course feedback." },
      { status: 401, headers }
    );
  }

  const course = getCourseBySlug(params.slug);
  if (!course) {
    return data({ error: "Course not found." }, { status: 404, headers });
  }

  const feedback = getOwnCourseFeedback(userId, course.id);
  const canRate = canRateCourse(userId, course);
  if (!canRate && feedback.rating === null) {
    return data(
      { error: "Only enrolled students can rate this course." },
      { status: 403, headers }
    );
  }

  return data(
    {
      feedback,
      canRate,
      instructorId: course.instructorId,
      instructorName:
        getUserById(course.instructorId)?.name ?? "the course instructor",
    },
    { headers }
  );
}
