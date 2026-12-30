import Link from "next/link";
import { notFound } from "next/navigation";

import { ActivityLog } from "@/components/ActivityLog";
import { ContactsEditor } from "@/components/ContactsEditor";
import { CostEditor } from "@/components/CostEditor";
import { MaterialsEditor } from "@/components/MaterialsEditor";
import { ResourceEditor } from "@/components/ResourceEditor";
import { StaffEditor } from "@/components/StaffEditor";
import { TaskTable } from "@/components/TaskTable";
import { currentProfile, getEngagement, todayIso } from "@/lib/db";
import { isSupabaseConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

const LONG_DATE = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * The working page for one engagement: everything a contractor needs without
 * a HubSpot seat. Facts at the top, then contacts, tasks, materials, crew,
 * bookings, costs, and the sales thread at the bottom for context.
 */
export default async function WorkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isSupabaseConfigured) notFound();

  const [detail, profile] = await Promise.all([getEngagement(id), currentProfile()]);
  if (!detail) notFound();

  const today = todayIso();
  const open = detail.tasks.filter((t) => t.status !== "done" && t.status !== "na");
  const overdue = open.filter((t) => t.due_date < today);
  const isOwner = profile?.role === "owner";
  const row = detail.row;

  const fieldsByKey = new Map((detail.program?.resources ?? []).map((r) => [r.key, r.fields ?? []]));
  const derivedByKey = new Map(
    (detail.generated?.resources ?? []).map((r) => [r.key, r.fieldDefaults]),
  );
  const documents = detail.program?.documents ?? [];
  const daysOut = row.delivery_date
    ? Math.round((Date.parse(`${row.delivery_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400_000)
    : null;

  return (
    <main>
      <nav className="crumbs">
        <Link href="/">Board</Link> / <Link href={`/engagements/${id}`}>Coordination doc</Link>
        {isOwner && (
          <>
            {" / "}
            <Link href={`/engagements/${id}/edit`}>Edit</Link>
          </>
        )}
      </nav>

      <h1>{row.client_name}</h1>
      <p className="sub">
        {detail.program?.name ?? <span className="fill">{row.hubspot_program ?? "no service"}</span>}
        {" "}&middot;{" "}
        {row.delivery_date ? (
          <>
            {LONG_DATE.format(new Date(`${row.delivery_date}T00:00:00Z`))}
            {daysOut !== null && daysOut >= 0 && <> ({daysOut} days out)</>}
          </>
        ) : (
          <strong>date not yet agreed</strong>
        )}{" "}
        &middot; {row.status}
      </p>

      <div className="kv">
        <div><span>Start time</span>{(row.params as Record<string, unknown>).event_start as string ?? <em className="fill">unknown</em>}</div>
        <div><span>City</span>{row.event_city ?? <em className="fill">unknown</em>}</div>
        <div><span>Venue</span>{row.venue_name ?? <em className="fill">unknown</em>}{row.venue_address && <div className="det" style={{ paddingLeft: 0 }}>{row.venue_address}</div>}</div>
        <div><span>Participants</span>{row.attendee_count ?? <em className="fill">unknown</em>}</div>
        <div><span>Charity partner</span>{row.charity_partner ?? <em className="fill">none named</em>}{row.charity_partner && !row.charity_confirmed && <span className="tag low">unconfirmed</span>}</div>
        <div><span>Lead</span>{row.lead_name ?? <em className="fill">unassigned</em>}</div>
      </div>

      {detail.generationError && (
        <p className="err">
          <strong>No timeline.</strong> {detail.generationError}
          {isOwner && (
            <>
              {" "}
              <Link href={`/engagements/${id}/edit`}>Fix on the edit page.</Link>
            </>
          )}
        </p>
      )}

      {detail.generated && (
        <p className={overdue.length > 0 ? "warn" : "band"}>
          <strong>{open.length} open tasks</strong>
          {overdue.length > 0 && <> &middot; <strong>{overdue.length} overdue</strong></>}
          {row.notes && <> &middot; {row.notes}</>}
        </p>
      )}

      {row.sales_notes && (
        <>
          <h2>What sales learned</h2>
          <pre className="activity-body">{row.sales_notes}</pre>
        </>
      )}

      <h2>Contacts</h2>
      <ContactsEditor engagementId={id} contacts={detail.contacts} isOwner={isOwner} />

      {(documents.length > 0 || detail.generated) && (
        <>
          <h2>Documents</h2>
          <ul className="cards">
            {detail.generated &&
              documents.map((d) => (
                <li key={d.key}>
                  <Link href={`/engagements/${id}/documents/${d.key}`}>
                    {d.title.replace("{{beneficiary_org}}", row.charity_partner ?? row.client_name)}
                  </Link>
                  <p className="det">
                    {d.audience}
                    {d.purpose && <> &middot; {d.purpose}</>}
                  </p>
                </li>
              ))}
            <li>
              <Link href={`/engagements/${id}`}>Logistics and coordination doc</Link>
              <p className="det">Internal. The crew, materials, run of show, tasks and costs.</p>
            </li>
          </ul>
        </>
      )}

      <h2>Tasks</h2>
      <TaskTable engagementId={id} tasks={detail.tasks} today={today} />

      <h2>Materials and shipments</h2>
      <MaterialsEditor engagementId={id} materials={detail.materials} today={today} isOwner={isOwner} />

      <h2>Crew</h2>
      <p className="band">
        Who is working the day. These people do not need accounts; this is the list that appears on
        the coordination doc.
      </p>
      <StaffEditor engagementId={id} staff={detail.staff} />

      <h2>Bookings</h2>
      <p className="band">
        Record what you booked: vendor, confirmation number, cost. The requirement beside each
        heading is computed from the program and the counts.
      </p>
      {detail.resources.length === 0 ? (
        <p className="band">No booking slots yet. They appear once the timeline is generated.</p>
      ) : (
        detail.resources.map((r) => (
          <ResourceEditor
            key={r.id}
            engagementId={id}
            resource={r}
            fieldNames={fieldsByKey.get(r.resource_key) ?? Object.keys(r.fields ?? {})}
            derived={derivedByKey.get(r.resource_key) ?? {}}
          />
        ))
      )}

      <h2>Costs</h2>
      <CostEditor engagementId={id} costs={detail.costs} />

      <h2>Sales thread</h2>
      <p className="band">
        Logged email, notes and meetings from HubSpot, newest first. Read-only here; the next pull
        refreshes it.
      </p>
      <ActivityLog activity={detail.activity} />
    </main>
  );
}
