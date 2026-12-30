import { NextResponse } from "next/server";

import { buildDigest } from "@/lib/digest";
import { addDays, todayIso } from "@/lib/db";
import type { Database, SyncRunRow } from "@/lib/db-types";
import { SITE_URL } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/service";
import { syncFromHubSpot } from "@/lib/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * The scheduled run: pull HubSpot, then mail the exception list.
 *
 * Protected by CRON_SECRET (Vercel sends it as a bearer token). Uses the
 * service client because there is no signed-in user; this is the one place
 * the app bypasses row-level security, and it only reads what the owner
 * could read anyway.
 *
 * Email goes through Resend when RESEND_API_KEY and DIGEST_TO are set. When
 * they are not, the digest is still returned in the response, so the route
 * is testable before email exists.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  const url = new URL(req.url);
  if (!secret || (auth !== `Bearer ${secret}` && url.searchParams.get("key") !== secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let supabase;
  try {
    supabase = createServiceClient();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }

  const skipSync = url.searchParams.get("sync") === "0";
  const sync = skipSync ? null : await syncFromHubSpot(supabase, { runBy: null });

  // Same counts the board computes, built with the service client.
  const engagements = await listForDigest(supabase);
  const { data: lastRun } = await supabase
    .from("sync_runs")
    .select("*")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const digest = buildDigest(engagements, (lastRun as SyncRunRow | null) ?? null, todayIso(), SITE_URL);

  let mailed: string | null = null;
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.DIGEST_TO;
  const from = process.env.DIGEST_FROM ?? "Delivery board <delivery@belegendary.org>";
  if (apiKey && to && url.searchParams.get("send") !== "0") {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: to.split(",").map((s) => s.trim()), subject: digest.subject, text: digest.text, html: digest.html }),
    });
    mailed = res.ok ? "sent" : `resend ${res.status}: ${(await res.text()).slice(0, 200)}`;
  }

  return NextResponse.json({
    sync: sync ? { status: sync.status, seen: sync.dealsSeen, created: sync.created, updated: sync.updated, error: sync.error, notes: sync.notes } : "skipped",
    mailed: mailed ?? "not configured (set RESEND_API_KEY and DIGEST_TO)",
    subject: digest.subject,
    reds: digest.reds,
    ambers: digest.ambers,
    text: digest.text,
  });
}

/** listEngagements, but over a service client instead of the cookie client. */
async function listForDigest(
  supabase: ReturnType<typeof createServiceClient>,
) {
  const today = todayIso();
  const weekOut = addDays(today, 7);
  const [eng, tasks, materials] = await Promise.all([
    supabase
      .from("engagements")
      .select(
        "id, client_name, delivery_date, date_pending, status, event_city, attendee_count, charity_partner, charity_confirmed, lead_name, hubspot_deal_id, hubspot_program, programs(name)",
      ),
    supabase.from("engagement_tasks").select("engagement_id, status, due_date").in("status", ["not_started", "in_progress"]),
    supabase.from("engagement_materials").select("engagement_id, state, needed_by").in("state", ["needed", "ordered", "shipped"]),
  ]);
  if (eng.error) throw new Error(eng.error.message);

  const tc = new Map<string, { open: number; overdue: number; week: number }>();
  for (const t of tasks.data ?? []) {
    const c = tc.get(t.engagement_id) ?? { open: 0, overdue: 0, week: 0 };
    c.open++;
    if (t.due_date < today) c.overdue++;
    else if (t.due_date <= weekOut) c.week++;
    tc.set(t.engagement_id, c);
  }
  const late = new Map<string, number>();
  for (const m of materials.data ?? []) {
    if (!m.needed_by) continue;
    const isLate = m.state === "needed" ? m.needed_by <= weekOut : m.needed_by < today;
    if (isLate) late.set(m.engagement_id, (late.get(m.engagement_id) ?? 0) + 1);
  }
  type Row = Database["public"]["Tables"]["engagements"]["Row"];
  return (eng.data ?? []).map((r) => {
    const row = r as unknown as Pick<Row, "id" | "client_name" | "delivery_date" | "date_pending" | "status" | "event_city" | "attendee_count" | "charity_partner" | "charity_confirmed" | "lead_name" | "hubspot_deal_id" | "hubspot_program"> & { programs: { name: string } | null };
    const c = tc.get(row.id);
    return {
      id: row.id,
      clientName: row.client_name,
      programName: row.programs?.name ?? null,
      hubspotProgram: row.hubspot_program,
      deliveryDate: row.delivery_date,
      datePending: row.date_pending,
      eventCity: row.event_city,
      attendeeCount: row.attendee_count,
      charityPartner: row.charity_partner,
      charityConfirmed: row.charity_confirmed,
      leadName: row.lead_name,
      status: row.status,
      hubspotDealId: row.hubspot_deal_id,
      openTasks: c?.open ?? 0,
      overdueTasks: c?.overdue ?? 0,
      dueThisWeek: c?.week ?? 0,
      materialsLate: late.get(row.id) ?? 0,
    };
  });
}
