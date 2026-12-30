import Link from "next/link";

import { MarkDeliveredButton } from "@/components/MarkDeliveredButton";
import { SyncButton } from "@/components/SyncButton";
import { currentProfile, latestSyncRun, listEngagements, todayIso } from "@/lib/db";
import { isSupabaseConfigured } from "@/lib/env";
import { engagementExceptions, pastDue, syncExceptions, upcoming } from "@/lib/exceptions";

export const dynamic = "force-dynamic";

const LONG_DATE = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function fmt(iso: string): string {
  return LONG_DATE.format(new Date(`${iso}T00:00:00Z`));
}

/**
 * The board. Not a list of engagements: a list of what needs a human today,
 * then the calendar. An engagement with nothing wrong appears only in the
 * calendar. When nothing needs a human the page says so in one line, and that
 * line is the point.
 */
export default async function Home() {
  if (!isSupabaseConfigured) {
    return (
      <main>
        <h1>Service Delivery</h1>
        <p className="err">
          <strong>Not configured.</strong> The database connection variables are missing from this
          deployment, so nothing can be shown. Set <code>NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
          <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>.
        </p>
      </main>
    );
  }

  const profile = await currentProfile();
  const isOwner = profile?.role === "owner";
  const today = todayIso();

  const [engagements, sync] = await Promise.all([
    listEngagements(),
    isOwner ? latestSyncRun() : Promise.resolve(null),
  ]);

  const exceptions = [
    ...(isOwner ? syncExceptions(sync, new Date()) : []),
    ...engagementExceptions(engagements, today),
  ];
  const calendar = upcoming(engagements, today);
  const undelivered = pastDue(engagements, today);
  const reds = exceptions.filter((e) => e.severity === "red").length;

  return (
    <main>
      <div className="toprow">
        <h1 style={{ margin: 0 }}>Delivery board</h1>
        {isOwner && <SyncButton />}
        {isOwner && (
          <Link className="cta" href="/engagements/new" style={{ marginLeft: "auto" }}>
            Add a client by hand
          </Link>
        )}
      </div>
      {isOwner && sync && (
        <p className="det" style={{ paddingLeft: 0, marginBottom: 16 }}>
          HubSpot last pulled {new Date(sync.started_at).toLocaleString("en-US")} &middot;{" "}
          {sync.status} &middot; {sync.deals_seen} closed deals, {sync.created} new, {sync.updated} updated
        </p>
      )}

      <h2>Needs a human</h2>
      {exceptions.length === 0 ? (
        <p className="calm">
          <strong>Nothing.</strong> Every active engagement has a date, a service, a lead, no overdue
          tasks and no late materials.
        </p>
      ) : (
        <ul className="exc">
          {exceptions.map((x, i) => (
            <li key={`${x.code}-${x.engagementId ?? "sync"}-${i}`} className={x.severity}>
              {x.engagementId ? (
                <Link href={`/engagements/${x.engagementId}/work`}>{x.clientName}</Link>
              ) : (
                <strong>HubSpot</strong>
              )}
              <span className="msg">{x.message}</span>
              {x.engagementId && isOwner && (x.code === "no_date" || x.code === "no_program" || x.code === "no_lead" || x.code === "charity_unconfirmed") && (
                <Link href={`/engagements/${x.engagementId}/edit`}>fix</Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {reds > 0 && (
        <p className="det" style={{ paddingLeft: 0 }}>
          {reds} red. Red means the event is at risk or the data is wrong. Amber means it is coming.
        </p>
      )}

      <h2>Coming up</h2>
      {calendar.length === 0 ? (
        <p className="band">No dated upcoming engagements.</p>
      ) : (
        <table className="cal">
          <thead>
            <tr>
              <th>Date</th>
              <th>Days</th>
              <th>Client</th>
              <th>Service</th>
              <th>City</th>
              <th className="n">People</th>
              <th>Lead</th>
              <th>Tasks</th>
              <th>Materials</th>
            </tr>
          </thead>
          <tbody>
            {calendar.map((e) => (
              <tr key={e.id} className={e.daysOut <= 7 ? "row-soon" : ""}>
                <td className="t">{fmt(e.deliveryDate!)}</td>
                <td className="n">{e.daysOut}</td>
                <td>
                  <Link href={`/engagements/${e.id}/work`}>{e.clientName}</Link>
                  <div className="det" style={{ paddingLeft: 0 }}>
                    <Link href={`/engagements/${e.id}`}>coordination doc</Link>
                    {isOwner && (
                      <>
                        {" · "}
                        <Link href={`/engagements/${e.id}/edit`}>edit</Link>
                      </>
                    )}
                  </div>
                </td>
                <td>{e.programName ?? <span className="fill">{e.hubspotProgram ?? "none"}</span>}</td>
                <td>{e.eventCity ?? <span className="fill">unknown</span>}</td>
                <td className="n">{e.attendeeCount ?? ""}</td>
                <td>{e.leadName ?? <span className="fill">unassigned</span>}</td>
                <td>
                  {e.openTasks ?? 0} open
                  {(e.overdueTasks ?? 0) > 0 && <>, <strong>{e.overdueTasks} overdue</strong></>}
                  {(e.dueThisWeek ?? 0) > 0 && <>, {e.dueThisWeek} this week</>}
                </td>
                <td>{(e.materialsLate ?? 0) > 0 ? <strong>{e.materialsLate} late</strong> : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {engagements.filter((e) => !e.deliveryDate && (e.status === "planning" || e.status === "confirmed")).length > 0 && (
        <>
          <h2>Closed, no date</h2>
          <ul className="cards">
            {engagements
              .filter((e) => !e.deliveryDate && (e.status === "planning" || e.status === "confirmed"))
              .map((e) => (
                <li key={e.id}>
                  <Link href={`/engagements/${e.id}/work`}>{e.clientName}</Link>
                  <p className="det">
                    {e.programName ?? e.hubspotProgram ?? "no service"} &middot; date pending
                    {e.eventCity && <> &middot; {e.eventCity}</>}
                  </p>
                </li>
              ))}
          </ul>
        </>
      )}

      {undelivered.length > 0 && (
        <>
          <h2>Past date, not marked delivered</h2>
          <p className="band">
            These happened. Mark them delivered so they leave the board; their tasks stop counting as
            overdue.
          </p>
          <ul className="cards">
            {undelivered.map((e) => (
              <li key={e.id}>
                <Link href={`/engagements/${e.id}/work`}>{e.clientName}</Link>
                <span className="links">{isOwner && <MarkDeliveredButton engagementId={e.id} />}</span>
                <p className="det">
                  {e.programName ?? e.hubspotProgram ?? "no service"} &middot; {fmt(e.deliveryDate!)}
                  {(e.overdueTasks ?? 0) > 0 && <> &middot; {e.overdueTasks} tasks never closed</>}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
