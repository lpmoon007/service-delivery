"use client";

import { useState } from "react";

import { saveEngagement, regenerate, setProgram } from "@/lib/actions";
import type { ProgramChoice } from "@/lib/db";
import type { EngagementRow, EngagementStatus } from "@/lib/db-types";
import type { Program } from "@/lib/types";
import { Feedback, useAction } from "./ActionFeedback";
import { ProgramParamFields } from "./ProgramParamFields";

const STATUSES: EngagementStatus[] = [
  "planning",
  "confirmed",
  "delivered",
  "closed",
  "cancelled",
];

/**
 * The inputs are generated from the program's declared parameters, so adding a
 * program is still a JSON file and never a form to write.
 *
 * An engagement that came from HubSpot can arrive with no service (the deal's
 * program has no template) or no date (closed, date pending). Both are shown
 * as what they are; the form does not force a value to exist.
 */
export function EngagementForm({
  row,
  program,
  programs,
}: {
  row: EngagementRow;
  program: Program | null;
  programs: ProgramChoice[];
}) {
  const save = useAction();
  const regen = useAction();
  const swap = useAction();
  const [pendingProgram, setPendingProgram] = useState(row.program_id ?? programs[0]?.id ?? "");
  const [datePending, setDatePending] = useState(!row.delivery_date);
  const params = (row.params ?? {}) as Record<string, unknown>;

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          save.run(() => saveEngagement(row.id, fd));
        }}
      >
        <h2>Engagement</h2>
        {row.hubspot_deal_id && (
          <p className="band">
            From HubSpot deal {row.hubspot_deal_id}. Client name, date, city, headcount and charity
            partner are refreshed from HubSpot on each pull until the engagement is marked
            delivered. Change them there, not here, or the next pull puts them back.
          </p>
        )}
        <div className="grid">
          <label>
            <span>Client name</span>
            <input name="client_name" defaultValue={row.client_name} required />
          </label>
          <label>
            <span>Delivery date</span>
            <input
              type="date"
              name="delivery_date"
              defaultValue={row.delivery_date ?? ""}
              disabled={datePending}
              required={!datePending}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              name="date_pending"
              checked={datePending}
              onChange={(e) => setDatePending(e.target.checked)}
            />
            <span>Date not yet agreed</span>
          </label>
          <label>
            <span>Status</span>
            <select name="status" defaultValue={row.status}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Lead (who runs the day)</span>
            <input name="lead_name" defaultValue={row.lead_name ?? ""} />
          </label>
          <label>
            <span>Event city</span>
            <input name="event_city" defaultValue={row.event_city ?? ""} />
          </label>
          <label>
            <span>Participants</span>
            <input name="attendee_count" className="num" inputMode="numeric" defaultValue={row.attendee_count ?? ""} />
          </label>
          <label>
            <span>Venue name</span>
            <input name="venue_name" defaultValue={row.venue_name ?? ""} />
          </label>
          <label>
            <span>Venue address</span>
            <input name="venue_address" defaultValue={row.venue_address ?? ""} />
          </label>
          <label>
            <span>Charity partner</span>
            <input name="charity_partner" defaultValue={row.charity_partner ?? ""} />
          </label>
          <label className="check">
            <input type="checkbox" name="charity_confirmed" defaultChecked={row.charity_confirmed} />
            <span>Charity partner confirmed in writing</span>
          </label>
        </div>

        {program ? (
          <>
            <h2>{program.name} parameters</h2>
            <p className="band">
              Changing a count or a date re-dates every task and recomputes every quantity. Saving
              regenerates the timeline automatically; task status is preserved.
            </p>
            <ProgramParamFields parameters={program.parameters} values={params} />
          </>
        ) : (
          <p className="warn">
            No service is set, so there are no parameters and no tasks. Choose one under Service
            below.
          </p>
        )}

        <label className="wide">
          <span>Notes</span>
          <textarea name="notes" rows={3} defaultValue={row.notes ?? ""} />
        </label>

        <button type="submit" disabled={save.pending}>
          {program && !datePending ? "Save and regenerate" : "Save"}
        </button>
        <Feedback result={save.result} pending={save.pending} />
      </form>

      <h2>Service</h2>
      <p className="band">
        {program ? (
          <>
            Currently <strong>{program.name}</strong>. Changing it discards this engagement&rsquo;s
            tasks and rebuilds them from the new template, because a task belongs to the service
            that defined it. Any status you had set on those tasks is lost.
          </>
        ) : (
          <>
            Pick the service this engagement delivers. The timeline is built from it the moment a
            delivery date is also set.
          </>
        )}
      </p>
      <div className="grid">
        <label>
          <span>Service</span>
          <select
            value={pendingProgram}
            onChange={(e) => setPendingProgram(e.target.value)}
            disabled={swap.pending}
          >
            {programs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button
        type="button"
        className="secondary"
        disabled={swap.pending || !pendingProgram || pendingProgram === row.program_id}
        onClick={() => swap.run(() => setProgram(row.id, pendingProgram))}
      >
        {program ? "Change service and rebuild" : "Set service and build"}
      </button>
      <Feedback result={swap.result} pending={swap.pending} />

      {program && (
        <>
          <h2>Regenerate only</h2>
          <p className="band">
            Rebuilds tasks, booking slots, cost lines and template material lines from the current
            template without changing anything above. Use this after the program JSON itself
            changes.
          </p>
          <button
            type="button"
            className="secondary"
            disabled={regen.pending}
            onClick={() => regen.run(() => regenerate(row.id))}
          >
            Regenerate from template
          </button>
          <Feedback result={regen.result} pending={regen.pending} />
        </>
      )}
    </>
  );
}
