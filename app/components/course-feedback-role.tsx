import type { UserRole } from "~/db/schema";

const roleLabels: Record<UserRole, string> = {
  student: "Student",
  instructor: "Instructor",
  admin: "Admin",
};

export function CourseFeedbackRole({ role }: { role: UserRole }) {
  return (
    <span className="inline-block rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
      {roleLabels[role]}
    </span>
  );
}
