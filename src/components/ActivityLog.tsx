import type { EngagementActivityRow } from "@/lib/db-types";

const WHEN = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/**
 * What sales and the client said to each other, copied from HubSpot by the
 * pull. Read-only: replies happen in email, and the next pull brings them here.
 */
export function ActivityLog({ activity }: { activity: EngagementActivityRow[] }) {
  if (activity.length === 0) {
    return <p className="band">No logged email or notes for this deal yet.</p>;
  }
  return (
    <div className="activity">
      {activity.map((a) => (
        <details key={a.id}>
          <summary>
            <span className="t">{WHEN.format(new Date(a.occurred_at))}</span>{" "}
            <span className="tag">{a.kind}{a.direction ? ` · ${a.direction.toLowerCase().replace("_", " ")}` : ""}</span>{" "}
            <strong>{a.subject ?? (a.body ? a.body.slice(0, 80) : "(no subject)")}</strong>
            {a.from_address && <span className="det"> from {a.from_address}</span>}
          </summary>
          <pre className="activity-body">{a.body ?? "(empty)"}</pre>
        </details>
      ))}
    </div>
  );
}
