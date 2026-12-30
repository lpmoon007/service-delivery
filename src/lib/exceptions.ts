/**
 * The exception list: what needs a human today.
 *
 * Pure function over summaries so the dashboard, the digest and the tests all
 * read the same list. An engagement that is going fine produces nothing here;
 * the dashboard then shows it only in the calendar strip. Delivered, closed and
 * cancelled engagements are out of scope entirely.
 */

import type { EngagementSummary } from "./db";
import type { SyncRunRow } from "./db-types";

export type Severity = "red" | "amber";

export interface Exception {
  severity: Severity;
  /** Stable code, so a test or a digest filter can name it. */
  code:
    | "sync_failed"
    | "sync_stale"
    | "sync_never"
    | "no_date"
    | "no_program"
    | "no_lead"
    | "charity_unconfirmed"
    | "tasks_overdue"
    | "materials_late"
    | "capacity_overlap"
    | "event_this_week";
  engagementId: string | null;
  clientName: string | null;
  message: string;
}

const ACTIVE = new Set(["planning", "confirmed"]);

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);
}

export function syncExceptions(run: SyncRunRow | null, now: Date): Exception[] {
  if (!run) {
    return [
      {
        severity: "amber",
        code: "sync_never",
        engagementId: null,
        clientName: null,
        message: "HubSpot has never been pulled. Closed deals are not on this board.",
      },
    ];
  }
  if (run.status === "failed") {
    return [
      {
        severity: "red",
        code: "sync_failed",
        engagementId: null,
        clientName: null,
        message: `Last HubSpot pull failed: ${run.error ?? "no detail recorded"}.`,
      },
    ];
  }
  const ageHours = (now.getTime() - Date.parse(run.started_at)) / 3_600_000;
  if (ageHours > 36) {
    return [
      {
        severity: "amber",
        code: "sync_stale",
        engagementId: null,
        clientName: null,
        message: `HubSpot last pulled ${Math.floor(ageHours / 24)} days ago. A deal closed since is not here.`,
      },
    ];
  }
  return [];
}

export function engagementExceptions(
  all: EngagementSummary[],
  today: string,
): Exception[] {
  const out: Exception[] = [];
  const active = all.filter((e) => ACTIVE.has(e.status));

  for (const e of active) {
    const base = { engagementId: e.id, clientName: e.clientName };
    const daysOut = e.deliveryDate ? daysBetween(today, e.deliveryDate) : null;

    if (!e.deliveryDate) {
      out.push({
        ...base,
        severity: "red",
        code: "no_date",
        message: "Closed, no event date. Nothing can be scheduled.",
      });
    }
    if (!e.programName) {
      out.push({
        ...base,
        severity: "red",
        code: "no_program",
        message: e.hubspotProgram
          ? `HubSpot program "${e.hubspotProgram}" has no template. No tasks exist.`
          : "No service chosen. No tasks exist.",
      });
    }
    if (daysOut !== null && daysOut <= 45 && !e.leadName) {
      out.push({
        ...base,
        severity: daysOut <= 21 ? "red" : "amber",
        code: "no_lead",
        message: `${daysOut} days out and nobody is named as lead.`,
      });
    }
    if (daysOut !== null && daysOut <= 30 && e.charityPartner && !e.charityConfirmed) {
      out.push({
        ...base,
        severity: daysOut <= 14 ? "red" : "amber",
        code: "charity_unconfirmed",
        message: `Charity partner ${e.charityPartner} not confirmed, ${daysOut} days out.`,
      });
    }
    if (daysOut !== null && daysOut <= 30 && !e.charityPartner && e.programName && e.programName !== "Operation You Matter") {
      out.push({
        ...base,
        severity: daysOut <= 14 ? "red" : "amber",
        code: "charity_unconfirmed",
        message: `No charity partner named, ${daysOut} days out.`,
      });
    }
    if ((e.overdueTasks ?? 0) > 0) {
      out.push({
        ...base,
        severity: (e.overdueTasks ?? 0) >= 5 || (daysOut !== null && daysOut <= 14) ? "red" : "amber",
        code: "tasks_overdue",
        message: `${e.overdueTasks} overdue task${e.overdueTasks === 1 ? "" : "s"}.`,
      });
    }
    if ((e.materialsLate ?? 0) > 0) {
      out.push({
        ...base,
        severity: "red",
        code: "materials_late",
        message: `${e.materialsLate} material line${e.materialsLate === 1 ? "" : "s"} past needed-by and not in hand.`,
      });
    }
    if (daysOut !== null && daysOut >= 0 && daysOut <= 7) {
      out.push({
        ...base,
        severity: "amber",
        code: "event_this_week",
        message: daysOut === 0 ? "Event is today." : `Event in ${daysOut} day${daysOut === 1 ? "" : "s"}.`,
      });
    }
  }

  // Capacity: two dated active events within two days of each other means one
  // crew cannot do both with travel. Pairs are reported once.
  const dated = active
    .filter((e): e is EngagementSummary & { deliveryDate: string } => !!e.deliveryDate && e.deliveryDate >= today)
    .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));
  for (let i = 0; i < dated.length; i++) {
    for (let j = i + 1; j < dated.length; j++) {
      const a = dated[i]!;
      const b = dated[j]!;
      const gap = daysBetween(a.deliveryDate, b.deliveryDate);
      if (gap > 2) break;
      out.push({
        severity: gap === 0 ? "red" : "amber",
        code: "capacity_overlap",
        engagementId: a.id,
        clientName: a.clientName,
        message:
          gap === 0
            ? `Same day as ${b.clientName} (${b.eventCity ?? "city unknown"}).`
            : `${gap} day${gap === 1 ? "" : "s"} before ${b.clientName} (${b.eventCity ?? "city unknown"}).`,
      });
    }
  }

  const rank = { red: 0, amber: 1 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** Dated, active, upcoming, soonest first. The calendar strip. */
export function upcoming(all: EngagementSummary[], today: string) {
  return all
    .filter((e) => ACTIVE.has(e.status) && e.deliveryDate && e.deliveryDate >= today)
    .sort((a, b) => a.deliveryDate!.localeCompare(b.deliveryDate!))
    .map((e) => ({ ...e, daysOut: daysBetween(today, e.deliveryDate!) }));
}

/** Active with a date in the past: delivered but never marked so. */
export function pastDue(all: EngagementSummary[], today: string) {
  return all.filter((e) => ACTIVE.has(e.status) && e.deliveryDate && e.deliveryDate < today);
}
