import { useEffect, useId, useRef, useState } from "react";
import { Link, useFetcher, useSearchParams } from "react-router";
import { AlertDialog } from "radix-ui";
import { toast } from "sonner";
import type { Route } from "./+types/courses.$slug";
import {
  getCourseBySlug,
  getCourseWithDetails,
  getLessonCountForCourse,
} from "~/services/courseService";
import { isUserEnrolled } from "~/services/enrollmentService";
import {
  calculateProgress,
  getLessonProgressForCourse,
  getNextIncompleteLesson,
} from "~/services/progressService";
import { getCurrentUserId } from "~/lib/session";
import { CourseStatus, LessonProgressStatus, UserRole } from "~/db/schema";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  TabsContentNoShift,
} from "~/components/ui/tabs";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  Pencil,
  PlayCircle,
  Users,
} from "lucide-react";
import { CourseImage } from "~/components/course-image";
import { UserAvatar } from "~/components/user-avatar";
import { data, isRouteErrorResponse } from "react-router";
import { formatDuration, formatPrice } from "~/lib/utils";
import { renderMarkdown } from "~/lib/markdown.server";
import { resolveCountry } from "~/lib/country.server";
import { calculatePppPrice, getCountryTierInfo } from "~/lib/ppp";
import { CourseRatingSummary } from "~/components/course-rating-summary";
import { CourseRatingDialog } from "~/components/course-rating-dialog";
import {
  CourseAudienceComposer,
  CourseAudienceThreads,
} from "~/components/course-audience-feedback";
import { CourseFeedbackRole } from "~/components/course-feedback-role";
import { RatingCommentMarkdown } from "~/components/rating-comment-markdown";
import { Textarea } from "~/components/ui/textarea";
import {
  countRatingComment,
  COURSE_FEEDBACK_AUDIENCE_LABELS,
  isCourseFeedbackAudience,
  MAX_RATING_COMMENT_LENGTH,
  parseCourseFeedback,
  type CourseFeedbackFailure,
} from "~/lib/course-feedback";
import {
  canRateCourse,
  getCourseFeedbackStaffRole,
  getCourseRatingSummaries,
  getUserCourseRating,
  getPublicCourseFeedback,
  getPublicFeedbackReplies,
  hidePublicFeedback,
  hidePublicFeedbackReply,
  postPublicFeedbackReply,
  saveCourseFeedback,
} from "~/services/courseRatingService";
import {
  canPostCourseAudienceFeedback,
  getCourseAudienceThreads,
  hideCourseAudienceMessage,
  saveCourseAudienceMessage,
} from "~/services/courseAudienceFeedbackService";

const feedbackPageParam = "feedbackPage";
const feedbackHeaders = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie",
};
const feedbackIdPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export function headers() {
  return feedbackHeaders;
}

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.course?.title ?? "Course";
  return [
    { title: `${title} — Cadence` },
    { name: "description", content: loaderData?.course?.description ?? "" },
  ];
}

export async function loader({ params, request }: Route.LoaderArgs) {
  const slug = params.slug;
  const course = getCourseBySlug(slug);

  if (!course) {
    throw data("Course not found", { status: 404 });
  }

  const courseWithDetails = getCourseWithDetails(course.id);
  if (!courseWithDetails) {
    throw data("Course not found", { status: 404 });
  }

  const lessonCount = getLessonCountForCourse(course.id);
  const currentUserId = await getCurrentUserId(request);
  const canRate =
    currentUserId !== null && canRateCourse(currentUserId, course);

  let enrolled = false;
  let progress = 0;
  let lessonProgressMap: Record<number, string> = {};
  let nextLessonId: number | null = null;

  if (currentUserId) {
    enrolled = isUserEnrolled(currentUserId, course.id);

    if (enrolled) {
      progress = calculateProgress(currentUserId, course.id, false, false);

      const progressRecords = getLessonProgressForCourse(
        currentUserId,
        course.id
      );
      for (const record of progressRecords) {
        lessonProgressMap[record.lessonId] = record.status;
      }

      const nextLesson = getNextIncompleteLesson(currentUserId, course.id);
      nextLessonId = nextLesson?.id ?? null;
    }
  }

  // Render sales copy from Markdown to HTML server-side
  const salesCopyHtml = courseWithDetails.salesCopy
    ? await renderMarkdown(courseWithDetails.salesCopy)
    : null;

  const country = await resolveCountry(request);
  const pppPrice = courseWithDetails.pppEnabled
    ? calculatePppPrice(courseWithDetails.price, country)
    : courseWithDetails.price;
  const tierInfo = getCountryTierInfo(country);

  const requestedPage = Number(
    new URL(request.url).searchParams.get(feedbackPageParam)
  );
  const feedbackPage =
    Number.isSafeInteger(requestedPage) &&
    requestedPage > 1 &&
    requestedPage <= Math.floor(Number.MAX_SAFE_INTEGER / 10)
      ? requestedPage
      : 1;

  const publicFeedback = getPublicCourseFeedback(
    course.id,
    feedbackPage,
    currentUserId
  );
  const staffFeedbackRole = getCourseFeedbackStaffRole(currentUserId, course);
  return {
    course: courseWithDetails,
    salesCopyHtml,
    lessonCount,
    enrolled,
    progress,
    lessonProgressMap,
    nextLessonId,
    currentUserId,
    canRate,
    myRating:
      currentUserId === null
        ? null
        : getUserCourseRating(currentUserId, course.id),
    publicFeedback,
    publicReplies: getPublicFeedbackReplies(
      course.id,
      publicFeedback.entries.map((entry) => entry.id),
      currentUserId
    ),
    audienceThreads: getCourseAudienceThreads(course.id, currentUserId),
    canPostComment: canPostCourseAudienceFeedback(course, currentUserId),
    staffFeedbackRole,
    feedbackPage,
    ratingSummary: getCourseRatingSummaries([course.id]).get(course.id),
    pppPrice,
    tierInfo,
  };
}

function feedbackActionError(
  error: string,
  status: number,
  field?: CourseFeedbackFailure["field"]
) {
  return data(
    { error, field, conflict: status === 409 },
    { status, headers: feedbackHeaders }
  );
}

export async function action({ params, request }: Route.ActionArgs) {
  if (request.method !== "POST") {
    return feedbackActionError(
      "Use the course feedback form to save your changes.",
      405
    );
  }

  const userId = await getCurrentUserId(request);
  if (userId === null) {
    return feedbackActionError("Sign in to rate this course.", 401);
  }

  const course = getCourseBySlug(params.slug);
  if (!course) {
    return feedbackActionError("Course not found.", 404);
  }

  const formData = await request.formData().catch(() => null);
  if (!formData) {
    return feedbackActionError(
      "Use the course feedback form to save your changes.",
      400
    );
  }
  const intent = formData.get("intent");
  if (formData.getAll("intent").length > 1) {
    return feedbackActionError("Choose one feedback action.", 400);
  }
  if (intent === "course-comment") {
    if (
      ["body", "audience", "recipientId", "parentId"].some(
        (field) => formData.getAll(field).length > 1
      )
    ) {
      return feedbackActionError("Choose one comment and audience.", 400);
    }
    const body = formData.get("body");
    const audience = formData.get("audience");
    const parentId = formData.get("parentId");
    const recipient = formData.get("recipientId");
    if (typeof body !== "string" || !isCourseFeedbackAudience(audience)) {
      return feedbackActionError(
        "Enter a comment and choose its audience.",
        400
      );
    }
    if (
      parentId !== null &&
      (typeof parentId !== "string" || !feedbackIdPattern.test(parentId))
    ) {
      return feedbackActionError("Choose a valid comment to reply to.", 400);
    }
    if (
      recipient !== null &&
      (typeof recipient !== "string" ||
        !/^[1-9]\d*$/.test(recipient) ||
        !Number.isSafeInteger(Number(recipient)))
    ) {
      return feedbackActionError("Review the private feedback recipient.", 400);
    }
    const result = saveCourseAudienceMessage(course.id, userId, {
      body,
      audience,
      parentId: parentId ?? undefined,
      recipientId: recipient === null ? undefined : Number(recipient),
    });
    if (!result.ok) return feedbackActionError(result.error, result.status);
    return data(
      {
        message:
          audience === "admins"
            ? "Your comment was sent privately to site admins."
            : audience === "instructor"
              ? "Your comment was sent privately to the assigned instructor."
              : parentId
                ? "Your reply was posted."
                : "Your comment was posted.",
      },
      { headers: feedbackHeaders }
    );
  }
  if (
    intent === "reply" ||
    intent === "hide-entry" ||
    intent === "hide-reply" ||
    intent === "hide-course-comment"
  ) {
    if (!getCourseFeedbackStaffRole(userId, course)) {
      return feedbackActionError(
        "Only authorized course staff can do this.",
        403
      );
    }
    const id = formData.get("feedbackId");
    if (typeof id !== "string" || !feedbackIdPattern.test(id)) {
      return feedbackActionError("Choose a valid feedback entry.", 400);
    }
    if (intent === "reply") {
      const reply = formData.get("reply");
      if (typeof reply !== "string")
        return feedbackActionError("Enter a reply.", 400);
      const result = postPublicFeedbackReply(course.id, id, userId, reply);
      if (result === 400)
        return feedbackActionError(
          "Enter a reply of 1 to 5,000 characters.",
          400
        );
      if (result === 403)
        return feedbackActionError(
          "Only authorized course staff can reply.",
          403
        );
      if (result === 404)
        return feedbackActionError(
          "This student comment is no longer available.",
          404
        );
      return data(
        { message: `Your reply for ${course.title} was posted.` },
        { headers: feedbackHeaders }
      );
    }
    const hidden =
      intent === "hide-course-comment"
        ? hideCourseAudienceMessage(course.id, userId, id)
        : (intent === "hide-entry"
            ? hidePublicFeedback
            : hidePublicFeedbackReply)(course.id, id, userId);
    if (!hidden)
      return feedbackActionError("This post could not be hidden.", 404);
    return data(
      { message: `Course feedback for ${course.title} was hidden.` },
      { headers: feedbackHeaders }
    );
  }
  const parsed = parseCourseFeedback(formData);
  if (!parsed.ok) {
    return feedbackActionError(parsed.error, parsed.status, parsed.field);
  }

  const result = saveCourseFeedback(userId, course.id, parsed.operations);
  if (!result.ok) {
    return feedbackActionError(result.error, result.status, result.field);
  }
  return data({ saved: result.saved }, { headers: feedbackHeaders });
}

export function HydrateFallback() {
  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6">
        <Skeleton className="h-4 w-48" />
      </nav>
      <div className="mb-8 grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Skeleton className="mb-6 aspect-video rounded-lg" />
          <Skeleton className="mb-2 h-4 w-20" />
          <Skeleton className="mb-3 h-9 w-3/4" />
          <Skeleton className="mb-2 h-4 w-full" />
          <Skeleton className="mb-4 h-4 w-2/3" />
          <div className="flex gap-4">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-24" />
          </div>
        </div>
        <div>
          <Card>
            <CardHeader>
              <Skeleton className="h-6 w-32" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-10 w-full" />
            </CardContent>
          </Card>
        </div>
      </div>
      <Skeleton className="mb-4 h-8 w-40" />
      <div className="space-y-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i}>
            <CardHeader>
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-4 w-20" />
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {Array.from({ length: 4 }).map((_, j) => (
                  <Skeleton key={j} className="h-8 w-full" />
                ))}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

export default function CourseDetail({ loaderData }: Route.ComponentProps) {
  const {
    course,
    salesCopyHtml,
    lessonCount,
    enrolled,
    progress,
    lessonProgressMap,
    nextLessonId,
    currentUserId,
    canRate,
    myRating,
    publicFeedback,
    publicReplies,
    audienceThreads,
    canPostComment,
    staffFeedbackRole,
    feedbackPage,
    ratingSummary,
    pppPrice,
    tierInfo,
  } = loaderData;
  const isInstructor = currentUserId === course.instructorId;
  const published = course.status === CourseStatus.Published;
  const [searchParams, setSearchParams] = useSearchParams();
  const priorFeedbackPage = useRef(feedbackPage);
  const feedbackHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (priorFeedbackPage.current !== feedbackPage) {
      feedbackHeading.current?.focus();
      priorFeedbackPage.current = feedbackPage;
    }
  }, [feedbackPage]);

  useEffect(() => {
    if (searchParams.get("already_enrolled") === "1") {
      toast.info("You're already enrolled in this course.");
      setSearchParams(
        (prev) => {
          prev.delete("already_enrolled");
          return prev;
        },
        { replace: true }
      );
    }
  }, [searchParams, setSearchParams]);

  const totalDuration = course.modules.reduce(
    (sum, mod) =>
      sum + mod.lessons.reduce((s, l) => s + (l.durationMinutes ?? 0), 0),
    0
  );

  const pppPriceLabel = formatPrice(pppPrice);
  const isDiscounted = pppPrice < course.price;

  const selfPurchaseLink = currentUserId
    ? `/courses/${course.slug}/purchase`
    : `/signup?redirectTo=${encodeURIComponent(`/courses/${course.slug}/purchase`)}`;

  const teamPurchaseLink = currentUserId
    ? `/courses/${course.slug}/purchase?mode=team`
    : `/signup?redirectTo=${encodeURIComponent(`/courses/${course.slug}/purchase?mode=team`)}`;

  const priceDisplay = (
    <div className="mb-3 text-center">
      {isDiscounted ? (
        <>
          <div className="text-sm text-muted-foreground line-through">
            {formatPrice(course.price)}
          </div>
          <div className="text-2xl font-bold">{pppPriceLabel}</div>
          <div className="mt-1 inline-block rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800 dark:bg-green-900/30 dark:text-green-300">
            {tierInfo.label} — PPP discount
          </div>
        </>
      ) : (
        <div className="text-2xl font-bold">{pppPriceLabel}</div>
      )}
    </div>
  );

  const enrollButton = (
    <Tabs defaultValue="self">
      <TabsList className="mb-4 w-full">
        <TabsTrigger value="self" className="flex-1 text-xs">
          Buy for Myself
        </TabsTrigger>
        <TabsTrigger value="team" className="flex-1 text-xs">
          Buy for Team
        </TabsTrigger>
      </TabsList>
      <TabsContentNoShift>
        <TabsContent value="self" forceMount>
          {priceDisplay}
          <Link to={selfPurchaseLink}>
            <Button size="lg" className="w-full">
              Enroll Now — {pppPriceLabel}
            </Button>
          </Link>
        </TabsContent>
        <TabsContent value="team" forceMount>
          {priceDisplay}
          <Link to={teamPurchaseLink}>
            <Button size="lg" variant="outline" className="w-full">
              Buy for Your Team
            </Button>
          </Link>
        </TabsContent>
      </TabsContentNoShift>
    </Tabs>
  );

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      {/* Breadcrumb */}
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/courses" className="hover:text-foreground">
          Courses
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">{course.title}</span>
      </nav>

      {/* Hero section */}
      <div className="mb-8">
        <div className="mb-6 aspect-video max-h-64 overflow-hidden rounded-lg">
          <CourseImage
            src={course.coverImageUrl}
            alt={course.title}
            className="h-full w-full object-cover"
          />
        </div>
        <div className="mb-2 text-sm font-medium text-primary">
          {course.categoryName}
        </div>
        <div className="mb-3 flex items-start justify-between gap-4">
          <h1 className="text-4xl font-bold">{course.title}</h1>
          {currentUserId === course.instructorId && (
            <Link to={`/instructor/${course.id}`}>
              <Button variant="outline" size="sm" className="shrink-0">
                <Pencil className="mr-1.5 size-3.5" />
                Edit Course
              </Button>
            </Link>
          )}
        </div>
        <p className="mb-4 text-lg text-muted-foreground">
          {course.description}
        </p>
        <div className="flex items-center gap-4 text-sm text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <UserAvatar
              name={course.instructorName}
              avatarUrl={course.instructorAvatarUrl}
              className="size-5"
            />
            {course.instructorName}
          </span>
          <span className="flex items-center gap-1">
            <BookOpen className="size-4" />
            {lessonCount} lessons
          </span>
          {totalDuration > 0 && (
            <span className="flex items-center gap-1">
              <Clock className="size-4" />
              {formatDuration(totalDuration, true, false, false)} total
            </span>
          )}
        </div>
      </div>

      {(published || myRating !== null) && (
        <section className="mb-8 space-y-3" aria-labelledby="course-feedback">
          <h2 ref={feedbackHeading} id="course-feedback" tabIndex={-1} className="text-xl font-semibold">
            Course feedback
          </h2>
          {published && <CourseRatingSummary summary={ratingSummary} />}
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
            {(canRate || myRating !== null) && (
              <CourseRatingDialog
                key={`${course.id}:${currentUserId}`}
                title={course.title}
                slug={course.slug}
                rating={myRating}
              />
            )}
            {published && canPostComment && (
              <CourseAudienceComposer
                title={course.title}
                actionPath={`/courses/${encodeURIComponent(course.slug)}`}
                instructorId={course.instructorId}
                instructorName={course.instructorName}
                canParticipate={enrolled || staffFeedbackRole !== null}
              />
            )}
            {currentUserId !== null && (
              <Link to="/feedback/sent" className="text-sm underline">
                View your sent feedback
              </Link>
            )}
          </div>
          {published && (
            <PublicCourseFeedback
              title={course.title}
              page={feedbackPage}
              searchParams={searchParams}
              replies={publicReplies}
              staffRole={staffFeedbackRole}
              audienceThreads={audienceThreads}
              canPostComment={canPostComment}
              canParticipate={enrolled || staffFeedbackRole !== null}
              actionPath={`/courses/${encodeURIComponent(course.slug)}`}
              instructorId={course.instructorId}
              instructorName={course.instructorName}
              signedIn={currentUserId !== null}
              focusFeedbackHeading={() => feedbackHeading.current?.focus()}
              {...publicFeedback}
            />
          )}
        </section>
      )}

      {/* Two-column: sales copy left, sidebar right */}
      <div className="grid gap-8 lg:grid-cols-3">
        {/* Left column: sales copy + course content */}
        <div className="lg:col-span-2">
          {salesCopyHtml ? (
            <div
              className="prose prose-neutral dark:prose-invert max-w-none"
              dangerouslySetInnerHTML={{ __html: salesCopyHtml }}
            />
          ) : (
            <p className="text-muted-foreground">{course.description}</p>
          )}

          {/* Bottom CTA */}
          {!enrolled && !isInstructor && (
            <div className="mt-8 rounded-lg border bg-muted/50 p-6">
              <h3 className="mb-2 text-lg font-semibold">
                Ready to get started?
              </h3>
              <p className="mb-4 text-sm text-muted-foreground">
                Join this course and start learning today.
              </p>
              {enrollButton}
            </div>
          )}

          <div className="mt-8">
            <CourseContent
              course={course}
              enrolled={enrolled}
              isInstructor={isInstructor}
              lessonProgressMap={lessonProgressMap}
            />
          </div>
        </div>

        {/* Right column: progress/enrollment card */}
        <div className="space-y-6">
          <Card className="sticky top-6">
            <CardHeader>
              <h2 className="text-lg font-semibold">
                {isInstructor
                  ? "Your Course"
                  : enrolled
                    ? "Your Progress"
                    : "Get Started"}
              </h2>
            </CardHeader>
            <CardContent className="space-y-4">
              {isInstructor ? (
                <Link to={`/instructor/${course.id}`}>
                  <Button className="w-full">
                    <Pencil className="mr-2 size-4" />
                    Manage Course
                  </Button>
                </Link>
              ) : enrolled ? (
                <>
                  <div className="mb-2 flex items-center justify-between text-sm">
                    <span>{progress}% complete</span>
                  </div>
                  <div className="mb-4 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  {course.modules.length > 0 &&
                    (() => {
                      const targetLessonId =
                        nextLessonId ?? course.modules[0].lessons[0]?.id;
                      return targetLessonId ? (
                        <Link
                          to={`/courses/${course.slug}/lessons/${targetLessonId}`}
                        >
                          <Button className="w-full">
                            <PlayCircle className="mr-2 size-4" />
                            {progress > 0
                              ? "Continue Learning"
                              : "Start Course"}
                          </Button>
                        </Link>
                      ) : null;
                    })()}
                  <Link to={teamPurchaseLink}>
                    <Button variant="outline" className="w-full">
                      <Users className="mr-2 size-4" />
                      Buy More Seats
                    </Button>
                  </Link>
                </>
              ) : (
                enrollButton
              )}
              <div className="space-y-2 pt-2 text-sm text-muted-foreground">
                <div className="flex items-center gap-2">
                  <BookOpen className="size-4" />
                  <span>{lessonCount} lessons</span>
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="size-4" />
                  <span>
                    {formatDuration(totalDuration, true, false, false)} total
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <UserAvatar
                    name={course.instructorName}
                    avatarUrl={course.instructorAvatarUrl}
                    className="size-5"
                  />
                  <span>Taught by {course.instructorName}</span>
                </div>
                {course.instructorBio && (
                  <p className="mt-2 text-xs leading-relaxed">
                    {course.instructorBio}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function PublicCourseFeedback({
  title,
  page,
  searchParams,
  entries,
  hasNext,
  replies,
  staffRole,
  audienceThreads,
  canPostComment,
  canParticipate,
  actionPath,
  instructorId,
  instructorName,
  signedIn,
  focusFeedbackHeading,
}: ReturnType<typeof getPublicCourseFeedback> & {
  title: string;
  page: number;
  searchParams: URLSearchParams;
  replies: ReturnType<typeof getPublicFeedbackReplies>;
  staffRole: UserRole.Admin | UserRole.Instructor | null;
  audienceThreads: ReturnType<typeof getCourseAudienceThreads>;
  canPostComment: boolean;
  canParticipate: boolean;
  actionPath: string;
  instructorId: number;
  instructorName: string;
  signedIn: boolean;
  focusFeedbackHeading: () => void;
}) {
  const moderation = useFetcher<typeof action>();
  const [target, setTarget] = useState<{
    id: string;
    name: string;
    intent: "hide-entry" | "hide-reply" | "hide-course-comment";
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const busy = moderation.state !== "idle";

  useEffect(() => {
    if (!pending.current || busy || !moderation.data) return;
    pending.current = false;
    if ("message" in moderation.data && moderation.data.message) {
      setNotice(moderation.data.message);
      setTarget(null);
    } else if ("error" in moderation.data && moderation.data.error) {
      setError(moderation.data.error);
    }
  }, [busy, moderation.data]);

  function hideButton(
    id: string,
    name: string,
    intent: "hide-entry" | "hide-reply" | "hide-course-comment"
  ) {
    const label =
      intent === "hide-entry"
        ? "Hide rating entry"
        : intent === "hide-reply"
          ? "Hide reply"
          : "Hide comment";
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={`${label} from ${name} on ${title}`}
        onClick={(event) => {
          trigger.current = event.currentTarget;
          setError("");
          setNotice("");
          setTarget({ id, name, intent });
        }}
      >
        {label}
      </Button>
    );
  }

  function feedbackPageHref(nextPage: number) {
    const params = new URLSearchParams(searchParams);
    if (nextPage === 1) params.delete(feedbackPageParam);
    else params.set(feedbackPageParam, String(nextPage));
    const search = params.toString();
    return `${search ? `?${search}` : ""}#course-feedback`;
  }

  return (
    <>
      <p role="status" className="text-sm empty:m-0">
        {notice}
      </p>
      {entries.length > 0 ? (
        <ul className="space-y-3">
          {entries.map((entry) => (
            <li key={entry.id}>
              <article className="space-y-2 rounded-lg border p-4">
                <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 className="font-semibold">
                    {entry.authorName ?? "Anonymous enrolled student"} — {title}
                  </h3>
                  <CourseFeedbackRole role={UserRole.Student} />
                </header>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <p>{entry.rating} out of 5 stars</p>
                  {entry.body && (
                    <p className="text-sm text-muted-foreground">
                      {COURSE_FEEDBACK_AUDIENCE_LABELS[entry.audience]}
                    </p>
                  )}
                </div>
                {entry.body && <RatingCommentMarkdown body={entry.body} />}
                <PublicFeedbackReplies
                  replies={replies.filter(
                    (reply) => reply.publicationId === entry.id
                  )}
                  renderHide={
                    staffRole
                      ? (id, name) => hideButton(id, name, "hide-reply")
                      : undefined
                  }
                />
                {staffRole && entry.body && (
                  <PublicFeedbackReplyForm
                    entryId={entry.id}
                    title={title}
                    author={entry.authorName ?? "Anonymous enrolled student"}
                    audience={entry.audience}
                  />
                )}
                {staffRole &&
                  hideButton(
                    entry.id,
                    entry.authorName ?? "Anonymous enrolled student",
                    "hide-entry"
                  )}
              </article>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {!signedIn ? (
            <Link
              className="font-medium text-primary underline underline-offset-4"
              to={`/login?redirectTo=${encodeURIComponent(actionPath + "#course-feedback")}`}
            >
              Sign in to read course comments
            </Link>
          ) : page === 1
              ? "No visible rating comments yet."
              : "No public feedback on this page."}
        </p>
      )}
      <CourseAudienceThreads
        title={title}
        actionPath={actionPath}
        instructorId={instructorId}
        instructorName={instructorName}
        canParticipate={canParticipate}
        canPost={canPostComment && canParticipate}
        canModerate={staffRole !== null}
        threads={audienceThreads}
        renderHide={(id, name) => hideButton(id, name, "hide-course-comment")}
      />
      <AlertDialog.Root
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !pending.current) setTarget(null);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
          <AlertDialog.Content
            className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-lg border bg-background p-6 shadow-lg"
            onEscapeKeyDown={(event) => {
              if (pending.current) event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (trigger.current?.isConnected) trigger.current.focus();
              else focusFeedbackHeading();
            }}
          >
            <AlertDialog.Title className="text-lg font-semibold">
              Hide course feedback for {title}?
            </AlertDialog.Title>
            <AlertDialog.Description>
              Hide the{" "}
              {target?.intent === "hide-reply"
                ? "reply"
                : target?.intent === "hide-entry"
                  ? "rating entry and any replies"
                  : "comment and any replies"}{" "}
              from {target?.name}. The course average will stay the same.
            </AlertDialog.Description>
            <p role="alert" className="text-sm text-destructive empty:m-0">
              {error}
            </p>
            <moderation.Form
              method="post"
              className="flex flex-wrap justify-end gap-2"
              onSubmit={(event) => {
                if (pending.current) event.preventDefault();
                else pending.current = true;
              }}
            >
              <input type="hidden" name="intent" value={target?.intent ?? ""} />
              <input type="hidden" name="feedbackId" value={target?.id ?? ""} />
              <AlertDialog.Cancel asChild>
                <Button type="button" variant="outline" aria-disabled={busy}>
                  Cancel
                </Button>
              </AlertDialog.Cancel>
              <Button type="submit" variant="destructive" aria-disabled={busy}>
                {busy ? "Hiding…" : "Hide feedback"}
              </Button>
            </moderation.Form>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
      {(page > 1 || hasNext) && (
        <nav
          aria-label={`Public feedback pages for ${title}`}
          className="flex flex-wrap items-center gap-3"
        >
          {page > 1 && (
            <Button variant="outline" asChild>
              <Link to={feedbackPageHref(page - 1)}>Previous page</Link>
            </Button>
          )}
          <span>Page {page}</span>
          {hasNext && (
            <Button variant="outline" asChild>
              <Link to={feedbackPageHref(page + 1)}>Next page</Link>
            </Button>
          )}
        </nav>
      )}
    </>
  );
}

function PublicFeedbackReplies({
  replies,
  renderHide,
}: {
  replies: ReturnType<typeof getPublicFeedbackReplies>;
  renderHide?: (id: string, name: string) => React.ReactNode;
}) {
  if (!replies.length) return null;
  return (
    <ul aria-label="Staff replies" className="space-y-3 border-l pl-4">
      {replies.map((reply) => (
        <li key={reply.id} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {reply.name} <CourseFeedbackRole role={reply.role} />
            </p>
            {renderHide?.(reply.id, reply.name)}
          </div>
          <RatingCommentMarkdown body={reply.body} />
        </li>
      ))}
    </ul>
  );
}

function PublicFeedbackReplyForm({
  entryId,
  title,
  author,
  audience,
}: {
  entryId: string;
  title: string;
  author: string;
  audience: "site" | "enrolled";
}) {
  const actionResult = useFetcher<typeof action>();
  const [draft, setDraft] = useState("");
  const fieldId = useId();
  const inFlight = useRef(false);
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const busy = actionResult.state !== "idle";
  const message =
    actionResult.data && "message" in actionResult.data
      ? actionResult.data.message
      : "";
  const error =
    actionResult.data && "error" in actionResult.data
      ? actionResult.data.error
      : "";
  const length = countRatingComment(draft);

  useEffect(() => {
    if (!inFlight.current || busy || !actionResult.data) return;
    inFlight.current = false;
    if (message) {
      setDraft("");
      if (details.current) details.current.open = false;
      summary.current?.focus();
    }
  }, [busy, actionResult.data, message]);

  return (
    <div className="space-y-2">
      <details ref={details} className="space-y-2">
        <summary
          ref={summary}
          aria-describedby={message ? `${fieldId}-posted` : undefined}
          className="w-fit cursor-pointer rounded font-medium focus-visible:outline-2"
        >
          Reply to comment <span className="sr-only">by {author}</span>
        </summary>
        <actionResult.Form
          method="post"
          className="space-y-2"
          onSubmit={(event) => {
            if (
              inFlight.current ||
              !draft.trim() ||
              length > MAX_RATING_COMMENT_LENGTH
            )
              event.preventDefault();
            else inFlight.current = true;
          }}
        >
          <input type="hidden" name="intent" value="reply" />
          <input type="hidden" name="feedbackId" value={entryId} />
          <label htmlFor={fieldId} className="font-medium">
            Reply for {title}
          </label>
          <Textarea
            id={fieldId}
            name="reply"
            rows={4}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-describedby={`${fieldId}-help`}
            aria-invalid={length > MAX_RATING_COMMENT_LENGTH || undefined}
            required
          />
          <p id={`${fieldId}-help`} className="text-sm text-muted-foreground">
            Your name and role appear with your reply. Audience:{" "}
            {COURSE_FEEDBACK_AUDIENCE_LABELS[audience]}. Markdown is supported.{" "}
            {length.toLocaleString("en-US")} of 5,000 characters.
          </p>
          {length > MAX_RATING_COMMENT_LENGTH && (
            <p className="text-sm text-destructive">
              Shorten the reply to 5,000 characters or fewer.
            </p>
          )}
          <Button
            type="submit"
            className="aria-disabled:opacity-50"
            aria-disabled={
              busy || !draft.trim() || length > MAX_RATING_COMMENT_LENGTH
            }
          >
            {busy ? "Posting reply…" : "Post reply"}
          </Button>
          <p role="alert" className="text-sm text-destructive empty:m-0">
            {error}
          </p>
        </actionResult.Form>
      </details>
      <p id={`${fieldId}-posted`} className="text-sm empty:m-0">
        {message}
      </p>
    </div>
  );
}

function CourseContent({
  course,
  enrolled,
  isInstructor,
  lessonProgressMap,
}: {
  course: {
    id: number;
    slug: string;
    modules: Array<{
      id: number;
      title: string;
      lessons: Array<{
        id: number;
        title: string;
        durationMinutes: number | null;
      }>;
    }>;
  };
  enrolled: boolean;
  isInstructor: boolean;
  lessonProgressMap: Record<number, string>;
}) {
  return (
    <div>
      <h2 className="mb-4 text-2xl font-bold">Course Content</h2>
      {course.modules.length === 0 ? (
        <p className="text-muted-foreground">
          No content has been added to this course yet.
        </p>
      ) : (
        <div className="space-y-4">
          {course.modules.map((mod) => (
            <Card key={mod.id}>
              <CardHeader>
                <h3 className="font-semibold">
                  <Link
                    to={`/courses/${course.slug}/${mod.id}`}
                    className="hover:underline"
                  >
                    {mod.title}
                  </Link>
                </h3>
                <p className="text-sm text-muted-foreground">
                  {mod.lessons.length} lessons
                </p>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2">
                  {mod.lessons.map((lesson) => {
                    const status = lessonProgressMap[lesson.id];
                    const isCompleted =
                      status === LessonProgressStatus.Completed;
                    const isLessonInProgress =
                      status === LessonProgressStatus.InProgress;

                    if (isInstructor) {
                      return (
                        <li key={lesson.id}>
                          <Link
                            to={`/instructor/${course.id}/lessons/${lesson.id}`}
                            className="flex items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted"
                          >
                            <Pencil className="size-4 shrink-0 text-muted-foreground" />
                            <span className="flex-1">{lesson.title}</span>
                            {lesson.durationMinutes && (
                              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                                <Clock className="size-3" />
                                {formatDuration(
                                  lesson.durationMinutes,
                                  true,
                                  false,
                                  false
                                )}
                              </span>
                            )}
                          </Link>
                        </li>
                      );
                    }

                    return (
                      <li key={lesson.id}>
                        {enrolled ? (
                          <Link
                            to={`/courses/${course.slug}/lessons/${lesson.id}`}
                            className="flex items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted"
                          >
                            {isCompleted ? (
                              <CheckCircle2 className="size-4 shrink-0 text-green-500" />
                            ) : isLessonInProgress ? (
                              <PlayCircle className="size-4 shrink-0 text-blue-500" />
                            ) : (
                              <Circle className="size-4 shrink-0 text-muted-foreground" />
                            )}
                            <span className="flex-1">{lesson.title}</span>
                            {lesson.durationMinutes && (
                              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                                <Clock className="size-3" />
                                {formatDuration(
                                  lesson.durationMinutes,
                                  true,
                                  false,
                                  false
                                )}
                              </span>
                            )}
                          </Link>
                        ) : (
                          <div className="flex items-center gap-3 px-3 py-2 text-sm">
                            <Circle className="size-4 shrink-0 text-muted-foreground" />
                            <span className="flex-1">{lesson.title}</span>
                            {lesson.durationMinutes && (
                              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                                <Clock className="size-3" />
                                {formatDuration(
                                  lesson.durationMinutes,
                                  true,
                                  false,
                                  false
                                )}
                              </span>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading this course.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 404) {
      title = "Course not found";
      message =
        "The course you're looking for doesn't exist or may have been removed.";
    } else if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <Link to="/courses">
            <Button variant="outline">Browse Courses</Button>
          </Link>
          <Link to="/">
            <Button>Go Home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
