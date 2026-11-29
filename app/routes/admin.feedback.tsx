import { data } from "react-router";
import type { Route } from "./+types/admin.feedback";
import { CourseFeedbackInboxEntry } from "~/components/course-feedback-inbox-entry";
import { getCurrentUserId } from "~/lib/session";
import { getAdminFeedbackInbox } from "~/services/courseAudienceFeedbackService";

const privateHeaders = { "Cache-Control": "private, no-store" };

export function headers() {
  return privateHeaders;
}

export function meta() {
  return [{ title: "Private feedback reports — Cadence" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await getCurrentUserId(request);
  if (userId === null) {
    throw data("Sign in as a site admin to read private feedback reports.", {
      status: 401,
      headers: privateHeaders,
    });
  }

  const reports = getAdminFeedbackInbox(userId);
  if (reports === null) {
    throw data("Only site admins can read private feedback reports.", {
      status: 403,
      headers: privateHeaders,
    });
  }

  return data({ reports }, { headers: privateHeaders });
}

export default function AdminFeedbackInbox({
  loaderData: { reports },
}: Route.ComponentProps) {
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6 lg:p-8">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold">Private feedback reports</h1>
        <p className="text-muted-foreground">
          Feedback sent privately to site admins. The author can also read their
          report.
        </p>
      </header>
      {reports.length ? (
        <ul className="space-y-4">
          {reports.map((report) => (
            <CourseFeedbackInboxEntry key={report.id} {...report} />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">There are no private reports.</p>
      )}
    </div>
  );
}
