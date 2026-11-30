// ─── Course Analytics Service ───
// Loads current course lessons and recorded progress for the selected enrollment group.

import { and, eq, inArray } from "drizzle-orm";
import { db } from "~/db";
import {
  lessonProgress,
  LessonProgressStatus,
  lessons,
  modules,
} from "~/db/schema";

type SelectedEnrollment = { userId: number };
type CourseProgressStatus = "notStarted" | "started" | "completed";

const progressBatchSize = 500;

export function getCourseAnalyticsProgress(
  courseId: number,
  selectedEnrollments: readonly SelectedEnrollment[]
) {
  const currentLessons = db
    .select({
      lessonId: lessons.id,
      lessonTitle: lessons.title,
      moduleTitle: modules.title,
    })
    .from(modules)
    .innerJoin(lessons, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .orderBy(modules.position, modules.id, lessons.position, lessons.id)
    .all();

  const progressByStudent = new Map<
    number,
    Map<number, LessonProgressStatus>
  >();
  if (currentLessons.length === 0) return { currentLessons, progressByStudent };

  const currentLessonIds = new Set(
    currentLessons.map(({ lessonId }) => lessonId)
  );
  const studentIds = selectedEnrollments.map(({ userId }) => userId);
  // Keep the bound parameter count below SQLite's limit for large courses.
  for (
    let offset = 0;
    offset < studentIds.length;
    offset += progressBatchSize
  ) {
    const progressRows = db
      .select({
        userId: lessonProgress.userId,
        lessonId: lessonProgress.lessonId,
        status: lessonProgress.status,
      })
      .from(lessonProgress)
      .innerJoin(lessons, eq(lessonProgress.lessonId, lessons.id))
      .innerJoin(modules, eq(lessons.moduleId, modules.id))
      .where(
        and(
          eq(modules.courseId, courseId),
          inArray(
            lessonProgress.userId,
            studentIds.slice(offset, offset + progressBatchSize)
          ),
          inArray(lessonProgress.status, [
            LessonProgressStatus.InProgress,
            LessonProgressStatus.Completed,
          ])
        )
      )
      .all();

    for (const { userId, lessonId, status } of progressRows) {
      if (!currentLessonIds.has(lessonId)) continue;
      let progress = progressByStudent.get(userId);
      if (!progress) {
        progress = new Map();
        progressByStudent.set(userId, progress);
      }
      if (progress.get(lessonId) !== LessonProgressStatus.Completed) {
        progress.set(lessonId, status);
      }
    }
  }

  return { currentLessons, progressByStudent };
}

export function getStudentCourseProgress(
  userId: number,
  {
    currentLessons,
    progressByStudent,
  }: ReturnType<typeof getCourseAnalyticsProgress>
): { status: CourseProgressStatus; rate: number } {
  const progress = progressByStudent.get(userId);
  const lessonCount = currentLessons.length;
  if (!progress?.size || lessonCount === 0) {
    return { status: "notStarted", rate: 0 };
  }

  let completedLessons = 0;
  for (const status of progress.values()) {
    if (status === LessonProgressStatus.Completed) completedLessons++;
  }

  const status = completedLessons === lessonCount ? "completed" : "started";
  return { status, rate: completedLessons / lessonCount };
}

export function getCourseCompletion(
  selectedEnrollments: readonly SelectedEnrollment[],
  courseProgress: ReturnType<typeof getCourseAnalyticsProgress>
) {
  if (courseProgress.currentLessons.length === 0) {
    return { kind: "no-lessons" as const, rate: null };
  }
  if (selectedEnrollments.length === 0) {
    return {
      kind: "no-enrollments" as const,
      notStarted: 0,
      started: 0,
      completed: 0,
      rate: null,
    };
  }

  const counts = { notStarted: 0, started: 0, completed: 0 };
  for (const { userId } of selectedEnrollments) {
    const { status } = getStudentCourseProgress(userId, courseProgress);
    counts[status]++;
  }

  return {
    kind: "available" as const,
    ...counts,
    rate: counts.completed / selectedEnrollments.length,
  };
}

export function getCourseLessonProgress({
  currentLessons,
  progressByStudent,
}: ReturnType<typeof getCourseAnalyticsProgress>) {
  const rows = currentLessons.map(({ lessonId, lessonTitle, moduleTitle }) => ({
    lessonId,
    lessonTitle,
    moduleTitle,
    completed: 0,
    reachedWithoutCompleting: 0,
  }));

  const indexByLessonId = new Map(
    rows.map(({ lessonId }, index) => [lessonId, index])
  );
  for (const progress of progressByStudent.values()) {
    for (const [lessonId, status] of progress) {
      const index = indexByLessonId.get(lessonId);
      if (index === undefined) continue;

      const row = rows[index];
      if (status === LessonProgressStatus.Completed) {
        row.completed++;
        const nextRow = rows[index + 1];
        if (
          nextRow &&
          progress.get(nextRow.lessonId) !== LessonProgressStatus.Completed
        ) {
          nextRow.reachedWithoutCompleting++;
        }
      } else if (index === 0 && status === LessonProgressStatus.InProgress) {
        row.reachedWithoutCompleting++;
      }
    }
  }

  return rows;
}
