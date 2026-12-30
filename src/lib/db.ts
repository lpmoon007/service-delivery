/**
 * Database reads for the delivery app.
 *
 * Every query here runs as the signed-in user, so row-level security decides
 * what comes back. A contractor asking for an engagement they are not assigned
 * to gets no rows rather than an error, which is why "not found" and "not
 * permitted" are deliberately the same outcome: the app must not reveal that a
 * record exists.
 *
 * There is no fixture fallback. When Supabase is not configured these throw a
 * NotConfiguredError and the page says so. Demo data that looks like real data
 * was how the deployed site sat unused for three months: it looked fine.
 */

import {
  derivedResourceValues,
  generateEngagement,
  type GeneratedEngagement,
} from "./generate";
import { isSupabaseConfigured } from "./env";
import { createClient } from "./supabase/server";
import type {
  EngagementActivityRow,
  EngagementContactRow,
  EngagementCostRow,
  EngagementMaterialRow,
  EngagementResourceRow,
  EngagementRow,
  EngagementStaffRow,
  EngagementTaskRow,
  ProgramRow,
  SyncRunRow,
} from "./db-types";
import type { EngagementParams, Program } from "./types";

export class NotConfiguredError extends Error {
  constructor() {
    super(
      "Supabase is not configured: NEXT_PUBLIC_SUPABASE_URL and " +
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY are missing.",
    );
    this.name = "NotConfiguredError";
  }
}

function requireConfigured(): void {
  if (!isSupabaseConfigured) throw new NotConfiguredError();
}

export interface EngagementSummary {
  id: string;
  clientName: string;
  programName: string | null;
  hubspotProgram: string | null;
  deliveryDate: string | null;
  datePending: boolean;
  eventCity: string | null;
  attendeeCount: number | null;
  charityPartner: string | null;
  charityConfirmed: boolean;
  leadName: string | null;
  status: string;
  hubspotDealId: string | null;
  /** Null when the caller cannot see task rows, which RLS may withhold. */
  openTasks: number | null;
  overdueTasks: number | null;
  dueThisWeek: number | null;
  materialsLate: number | null;
}

export interface EngagementDetail {
  row: EngagementRow;
  /** Null when the deal's program has no template. See row.hubspot_program. */
  program: Program | null;
  /**
   * Null when there is no program, no date, or the stored parameters do not
   * generate. generationError says which, so the page can say it too.
   */
  generated: GeneratedEngagement | null;
  generationError: string | null;
  tasks: EngagementTaskRow[];
  resources: EngagementResourceRow[];
  costs: EngagementCostRow[];
  staff: EngagementStaffRow[];
  contacts: EngagementContactRow[];
  materials: EngagementMaterialRow[];
  activity: EngagementActivityRow[];
  /** Values keyed "resourceKey.fieldName", flattened for the doc component. */
  resourceValues: Record<string, string>;
}

export interface ProgramChoice {
  id: string;
  code: string;
  name: string;
  summary: string | null;
  /** Declared parameters, so the new-engagement form builds itself. */
  parameters: Program["parameters"];
}

/** The program catalog, for the service picker. */
export async function listPrograms(): Promise<ProgramChoice[]> {
  requireConfigured();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("programs")
    .select("id, code, name, summary, definition")
    .eq("active", true)
    .order("name", { ascending: true });
  if (error) throw new Error(`listPrograms: ${error.message}`);

  return (data ?? []).map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    summary: r.summary,
    parameters: (r.definition as unknown as Program).parameters ?? [],
  }));
}

function asProgram(row: ProgramRow): Program {
  const d = row.definition;
  if (!d || typeof d !== "object") {
    throw new Error(`program ${row.code} has a malformed definition`);
  }
  return d as Program;
}

/**
 * Merge the stored params with the row's own columns. The columns are the
 * source of truth for client name, venue and headcount; params holds the rest
 * of the template inputs.
 */
function toParams(row: EngagementRow, program: Program): EngagementParams {
  const stored = row.params as Partial<EngagementParams>;
  return {
    ...stored,
    client: row.client_name,
    program: program.code,
    participants: stored.participants ?? row.attendee_count ?? undefined,
    beneficiary_org: stored.beneficiary_org ?? row.charity_partner ?? undefined,
    venue_name: row.venue_name ?? undefined,
    venue_address: row.venue_address ?? undefined,
  } as EngagementParams;
}

const WEEK_MS = 7 * 86400_000;

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Every engagement the caller may see, with the counts the dashboard needs.
 * Three queries, not one per engagement.
 */
export async function listEngagements(): Promise<EngagementSummary[]> {
  requireConfigured();
  const supabase = await createClient();
  const [eng, tasks, materials] = await Promise.all([
    supabase
      .from("engagements")
      .select(
        "id, client_name, delivery_date, date_pending, status, event_city, attendee_count, charity_partner, charity_confirmed, lead_name, hubspot_deal_id, hubspot_program, programs(name)",
      )
      .order("delivery_date", { ascending: true, nullsFirst: true }),
    supabase
      .from("engagement_tasks")
      .select("engagement_id, status, due_date")
      .in("status", ["not_started", "in_progress"]),
    supabase
      .from("engagement_materials")
      .select("engagement_id, state, needed_by")
      .in("state", ["needed", "ordered", "shipped"]),
  ]);
  if (eng.error) throw new Error(`listEngagements: ${eng.error.message}`);
  if (tasks.error) throw new Error(`listEngagements tasks: ${tasks.error.message}`);
  if (materials.error) throw new Error(`listEngagements materials: ${materials.error.message}`);

  const today = todayIso();
  const weekOut = addDays(today, 7);

  const taskCounts = new Map<string, { open: number; overdue: number; week: number }>();
  for (const t of tasks.data ?? []) {
    const c = taskCounts.get(t.engagement_id) ?? { open: 0, overdue: 0, week: 0 };
    c.open++;
    if (t.due_date < today) c.overdue++;
    else if (t.due_date <= weekOut) c.week++;
    taskCounts.set(t.engagement_id, c);
  }
  const lateMaterials = new Map<string, number>();
  for (const m of materials.data ?? []) {
    // "Late" is: still needed or in transit, and the needed-by date has passed
    // or is inside the week. Ordered-and-shipped is fine until needed_by.
    if (!m.needed_by) continue;
    const late = m.state === "needed" ? m.needed_by <= weekOut : m.needed_by < today;
    if (late) lateMaterials.set(m.engagement_id, (lateMaterials.get(m.engagement_id) ?? 0) + 1);
  }

  return (eng.data ?? []).map((r) => {
    const program = r.programs as unknown as { name: string } | null;
    const c = taskCounts.get(r.id);
    return {
      id: r.id,
      clientName: r.client_name,
      programName: program?.name ?? null,
      hubspotProgram: r.hubspot_program,
      deliveryDate: r.delivery_date,
      datePending: r.date_pending,
      eventCity: r.event_city,
      attendeeCount: r.attendee_count,
      charityPartner: r.charity_partner,
      charityConfirmed: r.charity_confirmed,
      leadName: r.lead_name,
      status: r.status,
      hubspotDealId: r.hubspot_deal_id,
      openTasks: c?.open ?? 0,
      overdueTasks: c?.overdue ?? 0,
      dueThisWeek: c?.week ?? 0,
      materialsLate: lateMaterials.get(r.id) ?? 0,
    };
  });
}

/** The most recent HubSpot pull, or null when none has run. Owner-only by RLS. */
export async function latestSyncRun(): Promise<SyncRunRow | null> {
  requireConfigured();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sync_runs")
    .select("*")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`latestSyncRun: ${error.message}`);
  return data ?? null;
}

/** Null when the engagement does not exist or the caller may not see it. */
export async function getEngagement(id: string): Promise<EngagementDetail | null> {
  requireConfigured();
  const supabase = await createClient();

  const { data: row, error } = await supabase
    .from("engagements")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(`getEngagement: ${error.message}`);
  if (!row) return null;

  let program: Program | null = null;
  if (row.program_id) {
    const { data: programRow, error: pErr } = await supabase
      .from("programs")
      .select("*")
      .eq("id", row.program_id)
      .maybeSingle();
    if (pErr) throw new Error(`getEngagement program: ${pErr.message}`);
    if (!programRow) throw new Error(`engagement ${id} references a missing program`);
    program = asProgram(programRow);
  }

  let generated: GeneratedEngagement | null = null;
  let generationError: string | null = null;
  if (!program) {
    generationError = row.hubspot_program
      ? `No template for the HubSpot program "${row.hubspot_program}". Pick a service on the edit page.`
      : "No service chosen. Pick one on the edit page.";
  } else if (!row.delivery_date) {
    generationError = "No delivery date yet. Tasks are dated backward from it.";
  } else {
    try {
      generated = generateEngagement(
        program,
        toParams(row, program),
        row.delivery_date,
        row.ros_overrides,
      );
    } catch (e) {
      generationError = e instanceof Error ? e.message : String(e);
    }
  }

  const [tasks, resources, costs, staff, contacts, materials, activity] = await Promise.all([
    supabase
      .from("engagement_tasks")
      .select("*")
      .eq("engagement_id", id)
      .order("due_date", { ascending: true }),
    supabase.from("engagement_resources").select("*").eq("engagement_id", id),
    // RLS filters owner-only lines out of a contractor's result set.
    supabase.from("engagement_costs").select("*").eq("engagement_id", id),
    supabase
      .from("engagement_staff")
      .select("*")
      .eq("engagement_id", id)
      .order("is_lead", { ascending: false })
      .order("sort_order", { ascending: true }),
    supabase
      .from("engagement_contacts")
      .select("*")
      .eq("engagement_id", id)
      .order("is_primary", { ascending: false })
      .order("kind", { ascending: true })
      .order("name", { ascending: true }),
    supabase
      .from("engagement_materials")
      .select("*")
      .eq("engagement_id", id)
      .order("needed_by", { ascending: true, nullsFirst: false })
      .order("item", { ascending: true }),
    supabase
      .from("engagement_activity")
      .select("*")
      .eq("engagement_id", id)
      .order("occurred_at", { ascending: false })
      .limit(40),
  ]);

  for (const [what, res] of [
    ["tasks", tasks],
    ["resources", resources],
    ["costs", costs],
    ["staff", staff],
    ["contacts", contacts],
    ["materials", materials],
    ["activity", activity],
  ] as const) {
    if (res.error) throw new Error(`getEngagement ${what}: ${res.error.message}`);
  }

  // What the engagement already knows goes in first; what a contractor typed
  // overwrites it.
  const resourceValues: Record<string, string> = generated
    ? derivedResourceValues(generated.resources)
    : {};
  for (const r of resources.data ?? []) {
    for (const [k, v] of Object.entries(r.fields ?? {})) {
      if (typeof v === "string" && v.trim()) resourceValues[`${r.resource_key}.${k}`] = v;
    }
  }

  return {
    row,
    program,
    generated,
    generationError,
    tasks: tasks.data ?? [],
    resources: resources.data ?? [],
    costs: costs.data ?? [],
    staff: staff.data ?? [],
    contacts: contacts.data ?? [],
    materials: materials.data ?? [],
    activity: activity.data ?? [],
    resourceValues,
  };
}

/** The signed-in user's profile, or null when not signed in. */
export async function currentProfile() {
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  return data ?? null;
}

/**
 * Write the generated tasks, resource slots, cost lines and material rows for
 * an engagement.
 *
 * Upserts on the stable template keys, so re-running after a delivery-date or
 * parameter change re-dates existing rows and adds new ones without losing the
 * status a contractor already set. Owner-only: the RLS write policies enforce
 * that regardless of who calls this.
 *
 * Throws when the engagement cannot generate; the caller reports why.
 */
export async function materializeEngagement(id: string): Promise<{
  tasks: number;
  resources: number;
  costs: number;
  materials: number;
}> {
  const detail = await getEngagement(id);
  if (!detail) throw new Error(`engagement ${id} not found or not permitted`);
  if (!detail.generated || !detail.program) {
    throw new Error(detail.generationError ?? "engagement cannot generate");
  }

  const supabase = await createClient();
  const { generated, program } = detail;

  const taskRows = generated.tasks.map((t) => ({
    engagement_id: id,
    source_key: t.sourceKey,
    phase: t.phase,
    title: t.title,
    offset_days: t.offset,
    due_date: t.dueDate,
    role: t.role,
  }));

  const resourceRows = generated.resources.map((r) => ({
    engagement_id: id,
    resource_key: r.key,
    label: r.label,
    computed_note: r.vehicle
      ? `${r.count} x ${r.vehicle}`
      : r.count !== null
        ? String(r.count)
        : null,
  }));

  const costRows = program.cost_lines.map((c) => ({
    engagement_id: id,
    line_key: c.key,
    label: c.label,
    visibility: c.visibility,
  }));

  // Materials: one row per template quantity, keyed so regeneration updates
  // the number in place. Needed-by defaults to two weeks before the event,
  // which is when things have to be in hand to ship; a coordinator moves it.
  const neededBy = addDays(generated.deliveryDate, -14);
  const materialRows = generated.quantities.map((q) => ({
    engagement_id: id,
    source_key: `${program.code}:${q.item}`,
    item: q.item,
    quantity: q.qty,
    needed_by: neededBy,
    note: q.note ?? q.basis,
  }));

  // Materials in two steps. First insert the rows that do not exist yet, with
  // their needed-by and note (ignoreDuplicates leaves existing rows alone).
  // Then update only the quantity on every template row, so a changed count
  // flows through while state, vendor, tracking and an edited note survive.
  const materialInsert = await supabase
    .from("engagement_materials")
    .upsert(materialRows, { onConflict: "engagement_id,source_key", ignoreDuplicates: true })
    .select("id");
  if (materialInsert.error) {
    throw new Error(`materializeEngagement materials: ${materialInsert.error.message}`);
  }
  const quantityUpdates = materialRows.map(({ engagement_id, source_key, item, quantity }) => ({
    engagement_id,
    source_key,
    item,
    quantity,
  }));

  const results = await Promise.all([
    supabase
      .from("engagement_tasks")
      .upsert(taskRows, { onConflict: "engagement_id,source_key" })
      .select("id"),
    supabase
      .from("engagement_resources")
      .upsert(resourceRows, { onConflict: "engagement_id,resource_key", ignoreDuplicates: true })
      .select("id"),
    supabase
      .from("engagement_costs")
      .upsert(costRows, { onConflict: "engagement_id,line_key", ignoreDuplicates: true })
      .select("id"),
    supabase
      .from("engagement_materials")
      .upsert(quantityUpdates, { onConflict: "engagement_id,source_key" })
      .select("id"),
  ]);

  const [t, r, c, m] = results;
  for (const [what, res] of [
    ["tasks", t],
    ["resources", r],
    ["costs", c],
    ["materials", m],
  ] as const) {
    if (res.error) throw new Error(`materializeEngagement ${what}: ${res.error.message}`);
  }

  return {
    tasks: t.data?.length ?? 0,
    resources: r.data?.length ?? 0,
    costs: c.data?.length ?? 0,
    materials: m.data?.length ?? 0,
  };
}

export { WEEK_MS, addDays };
