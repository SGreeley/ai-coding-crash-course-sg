import { Star } from "lucide-react";

type CourseRatingSummaryProps = {
  summary?: { average: number; count: number };
};

export function CourseRatingSummary({ summary }: CourseRatingSummaryProps) {
  return (
    <p className="flex items-center gap-1 text-sm text-muted-foreground">
      <Star className="size-4 shrink-0" aria-hidden="true" />
      {summary
        ? `${summary.average.toFixed(1)} out of 5 stars (${summary.count} ${summary.count === 1 ? "rating" : "ratings"})`
        : "No ratings yet"}
    </p>
  );
}
