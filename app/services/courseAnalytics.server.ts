import { and, eq, inArray } from "drizzle-orm";
import { db } from "~/db";
import {
  lessonProgress,
  LessonProgressStatus,
  lessons,
  modules,
} from "~/db/schema";

// ─── Course Analytics Service ───
// Loads current course lessons and recorded progress for the selected enrollment group.

type SelectedEnrollment = { userId: number };

const progressBatchSize = 500;

export function getCourseAnalyticsProgress(
  courseId: number,
  selectedEnrollments: readonly SelectedEnrollment[]
) {
  const currentLessons = db
    .select({
      lessonId: lessons.id,
      lessonTitle: lessons.title,
      moduleId: modules.id,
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

  const studentIds = [
    ...new Set(selectedEnrollments.map(({ userId }) => userId)),
  ];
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

export function getCourseCompletion(
  selectedEnrollments: readonly SelectedEnrollment[],
  {
    currentLessons,
    progressByStudent,
  }: ReturnType<typeof getCourseAnalyticsProgress>
) {
  if (currentLessons.length === 0) {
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

  let notStarted = 0;
  let started = 0;
  let completed = 0;
  for (const { userId } of selectedEnrollments) {
    const progress = progressByStudent.get(userId);
    if (!progress?.size) {
      notStarted++;
      continue;
    }

    let completedLessons = 0;
    for (const status of progress.values()) {
      if (status === LessonProgressStatus.Completed) completedLessons++;
    }
    if (completedLessons === currentLessons.length) {
      completed++;
    } else {
      started++;
    }
  }

  return {
    kind: "available" as const,
    notStarted,
    started,
    completed,
    rate: completed / selectedEnrollments.length,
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

  for (const [index, row] of rows.entries()) {
    const previousLesson = rows[index - 1];
    for (const progress of progressByStudent.values()) {
      const status = progress.get(row.lessonId);
      if (status === LessonProgressStatus.Completed) {
        row.completed++;
      } else if (
        previousLesson
          ? progress.get(previousLesson.lessonId) ===
            LessonProgressStatus.Completed
          : status === LessonProgressStatus.InProgress
      ) {
        row.reachedWithoutCompleting++;
      }
    }
  }

  return rows;
}
