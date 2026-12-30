/**
 * The HubSpot pull: Closed Won deals become engagements.
 *
 * One direction. HubSpot is read; this database is written. Keyed on
 * hubspot_deal_id, so a second run updates the same rows: the deal's identity
 * fields (client, program, date, city, headcount, charity) are HubSpot's to
 * change until the event is delivered, and anything the delivery side owns
 * (venue address, lead, params a coordinator typed, materials, tasks) is never
 * overwritten.
 *
 * Every run writes a sync_runs row first and finishes it last, so a crash in
 * the middle leaves a visible "running" row that the dashboard ages into a
 * stale exception rather than silence.
 *
 * Runs with whatever Supabase client it is handed: the signed-in owner's from
 * the dashboard button (RLS permits owner writes), or the service client from
 * the scheduled digest.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "./db-types";
import {
  fetchClosedWonDeals,
  fetchDealActivity,
  fetchDealContacts,
  PROGRAM_CODES,
  type HubSpotDeal,
} from "./hubspot";

type Client = SupabaseClient<Database>;

export interface SyncReport {
  runId: string | null;
  status: "ok" | "failed";
  dealsSeen: number;
  created: number;
  updated: number;
  skipped: number;
  /** One line per deal that needed attention. Shown on the dashboard. */
  notes: string[];
  error: string | null;
}

/** Deals that will never be delivery engagements. */
const SKIP_PROGRAMS = new Set(["executive_coaching", "kits_only", "other"]);

function noteFor(deal: HubSpotDeal, programId: string | null): string | null {
  const bits: string[] = [];
  if (!deal.eventDate && !deal.eventDatePending) bits.push("no event date and not flagged pending");
  if (!deal.program) bits.push("no program");
  else if (!programId && !SKIP_PROGRAMS.has(deal.program)) bits.push(`no template for ${deal.program}`);
  if (!deal.eventCity) bits.push("no city");
  if (deal.amount === null) bits.push("no amount");
  return bits.length ? `${deal.name}: ${bits.join(", ")}` : null;
}

export async function syncFromHubSpot(
  supabase: Client,
  opts: { runBy?: string | null; includeActivity?: boolean } = {},
): Promise<SyncReport> {
  const report: SyncReport = {
    runId: null,
    status: "ok",
    dealsSeen: 0,
    created: 0,
    updated: 0,
    skipped: 0,
    notes: [],
    error: null,
  };

  const { data: run, error: runErr } = await supabase
    .from("sync_runs")
    .insert({ source: "hubspot", run_by: opts.runBy ?? null })
    .select("id")
    .single();
  if (runErr || !run) {
    report.status = "failed";
    report.error = `could not record the sync run: ${runErr?.message ?? "no row"}. ` +
      "Only the owner can run a pull.";
    return report;
  }
  report.runId = run.id;

  try {
    const [deals, programs] = await Promise.all([
      fetchClosedWonDeals(),
      supabase.from("programs").select("id, code"),
    ]);
    if (programs.error) throw new Error(`programs: ${programs.error.message}`);
    const programIdByCode = new Map((programs.data ?? []).map((p) => [p.code, p.id]));

    report.dealsSeen = deals.length;

    for (const deal of deals) {
      if (deal.program && SKIP_PROGRAMS.has(deal.program)) {
        report.skipped++;
        continue;
      }
      const code = deal.program ? PROGRAM_CODES[deal.program] : undefined;
      const programId = code ? (programIdByCode.get(code) ?? null) : null;

      const note = noteFor(deal, programId);
      if (note) report.notes.push(note);

      const { data: existing, error: exErr } = await supabase
        .from("engagements")
        .select("id, status, program_id, params")
        .eq("hubspot_deal_id", deal.id)
        .maybeSingle();
      if (exErr) throw new Error(`lookup ${deal.name}: ${exErr.message}`);

      const today = new Date().toISOString().slice(0, 10);
      const past = !!deal.eventDate && deal.eventDate < today;

      // Fields HubSpot owns until delivery.
      const identity = {
        client_name: deal.name,
        delivery_date: deal.eventDate,
        date_pending: !deal.eventDate,
        event_city: deal.eventCity,
        attendee_count: deal.attendeeCount,
        charity_partner: deal.charityPartner,
        hubspot_program: deal.program,
        hubspot_closed_at: deal.closedAt,
        hubspot_synced_at: new Date().toISOString(),
        sales_notes: [deal.description, deal.nextStep && `Next step: ${deal.nextStep}`]
          .filter(Boolean)
          .join("\n\n") || null,
      };

      let engagementId: string;
      if (existing) {
        // A delivered or closed engagement is history; HubSpot no longer
        // overrides it. Program is set only when still unset here: a
        // coordinator who chose a service keeps it.
        const frozen = existing.status === "delivered" || existing.status === "closed" || existing.status === "cancelled";
        const update = frozen
          ? { hubspot_synced_at: identity.hubspot_synced_at }
          : {
              ...identity,
              ...(existing.program_id ? {} : { program_id: programId }),
              // Venue name and start time only fill gaps in params.
              params: mergeParams(existing.params as Record<string, unknown>, deal),
              ...(past ? { status: "delivered" as const } : {}),
            };
        const { error } = await supabase.from("engagements").update(update).eq("id", existing.id);
        if (error) throw new Error(`update ${deal.name}: ${error.message}`);
        engagementId = existing.id;
        report.updated++;
      } else {
        const { data, error } = await supabase
          .from("engagements")
          .insert({
            hubspot_deal_id: deal.id,
            program_id: programId,
            status: past ? "delivered" : "confirmed",
            params: mergeParams({}, deal),
            ros_overrides: {},
            venue_name: deal.venueName,
            ...identity,
          })
          .select("id")
          .single();
        if (error || !data) throw new Error(`insert ${deal.name}: ${error?.message ?? "no row"}`);
        engagementId = data.id;
        report.created++;
      }

      // Fee: owner-only table, upsert so a corrected amount flows through.
      if (deal.amount !== null) {
        const { error } = await supabase
          .from("engagement_financials")
          .upsert({ engagement_id: engagementId, client_fee: deal.amount }, { onConflict: "engagement_id" });
        if (error) throw new Error(`fee ${deal.name}: ${error.message}`);
      }

      // Contacts: HubSpot's client contacts, keyed on their HubSpot id so edits
      // made here to kind or notes survive, while name/email/phone follow HubSpot.
      const contacts = await fetchDealContacts(deal.id);
      if (contacts.length) {
        const rows = contacts.map((c, i) => ({
          engagement_id: engagementId,
          hubspot_contact_id: c.id,
          kind: "client" as const,
          name: [c.firstName, c.lastName].filter(Boolean).join(" ") || c.email || `Contact ${c.id}`,
          email: c.email,
          phone: c.phone,
          title: c.title,
          organization: c.company,
          is_primary: i === 0,
        }));
        const { error } = await supabase
          .from("engagement_contacts")
          .upsert(rows, { onConflict: "engagement_id,hubspot_contact_id" });
        if (error) throw new Error(`contacts ${deal.name}: ${error.message}`);
      }

      // Activity: skipped for delivered engagements, nobody reads old threads.
      // A failure here (most likely a missing sales-email-read scope) is noted
      // per deal rather than failing the pull: the deal itself still lands.
      if (opts.includeActivity !== false && !past) {
        let activity: Awaited<ReturnType<typeof fetchDealActivity>> = [];
        try {
          activity = await fetchDealActivity(deal.id);
        } catch (e) {
          report.notes.push(
            `${deal.name}: sales thread not copied (${e instanceof Error ? e.message.slice(0, 160) : String(e)})`,
          );
        }
        if (activity.length) {
          const rows = activity.map((a) => ({
            engagement_id: engagementId,
            hubspot_id: a.id,
            kind: a.kind,
            occurred_at: a.occurredAt,
            direction: a.direction,
            subject: a.subject,
            from_address: a.from,
            to_address: a.to,
            body: a.body,
          }));
          const { error } = await supabase
            .from("engagement_activity")
            .upsert(rows, { onConflict: "engagement_id,hubspot_id" });
          if (error) throw new Error(`activity ${deal.name}: ${error.message}`);
        }
      }
    }
  } catch (e) {
    report.status = "failed";
    report.error = e instanceof Error ? e.message : String(e);
  }

  await supabase
    .from("sync_runs")
    .update({
      finished_at: new Date().toISOString(),
      status: report.status,
      deals_seen: report.dealsSeen,
      created: report.created,
      updated: report.updated,
      skipped: report.skipped,
      error: report.error,
      detail: report.notes,
    })
    .eq("id", run.id);

  return report;
}

/** Fill template inputs HubSpot knows, without touching ones already typed. */
function mergeParams(existing: Record<string, unknown>, deal: HubSpotDeal): Record<string, unknown> {
  const out = { ...existing };
  if (out.event_start === undefined && deal.eventStartTime) out.event_start = deal.eventStartTime;
  if (out.participants === undefined && deal.attendeeCount !== null) out.participants = deal.attendeeCount;
  if (out.beneficiary_org === undefined && deal.charityPartner) out.beneficiary_org = deal.charityPartner;
  return out;
}
