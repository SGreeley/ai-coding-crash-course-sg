// ─── Enrollment Date Filter ───
// Reads the shared enrollment date selection from URL search parameters.

import { z } from "zod";

export type EnrollmentDateFilter =
  | { kind: "all"; start: ""; end: "" }
  | { kind: "range"; start: string; end: string };

type EnrollmentDateSelection =
  | EnrollmentDateFilter
  | { kind: "invalid"; start: string; end: string; error: string };

const calendarDate = z.string().date();

export function parseEnrollmentDateFilter(
  searchParams: URLSearchParams
): EnrollmentDateSelection {
  if (!searchParams.has("start") && !searchParams.has("end")) {
    return { kind: "all", start: "", end: "" };
  }

  const start = searchParams.get("start") ?? "";
  const end = searchParams.get("end") ?? "";
  const invalid = { kind: "invalid" as const, start, end };
  if (!start || !end) {
    return { ...invalid, error: "Enter both a start and an end date." };
  }
  if (
    !calendarDate.safeParse(start).success ||
    !calendarDate.safeParse(end).success
  ) {
    return { ...invalid, error: "Enter valid dates in YYYY-MM-DD format." };
  }
  if (start > end) {
    return {
      ...invalid,
      error: "The start date must be on or before the end date.",
    };
  }

  return { kind: "range", start, end };
}

export function formatEnrollmentDateFilter(filter: EnrollmentDateFilter) {
  return filter.kind === "range"
    ? `${filter.start} through ${filter.end} (UTC)`
    : "All time";
}
