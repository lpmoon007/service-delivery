/**
 * Read-only HubSpot client for the delivery pull.
 *
 * Server only. The token is a private-app token with read scopes on deals,
 * contacts, companies and sales email. Nothing in this file issues a write to
 * HubSpot and nothing should: HubSpot owns the sale, this app owns the
 * delivery, and the boundary is one-way in.
 *
 * Every function throws on a non-2xx response with the status and HubSpot's
 * message, so a revoked token or a missing scope surfaces as a failed sync run
 * rather than an empty dashboard.
 */

const BASE = "https://api.hubapi.com";

function token(): string {
  const t = process.env.HUBSPOT_PRIVATE_APP_TOKEN;
  if (!t) {
    throw new Error(
      "HUBSPOT_PRIVATE_APP_TOKEN is not set. Create a private app in HubSpot " +
        "(Settings, Integrations, Private Apps) with read scopes on deals, contacts, " +
        "companies and sales email, and put its token in the environment.",
    );
  }
  return t;
}

async function hs<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token()}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`HubSpot ${init.method ?? "GET"} ${path} failed: ${res.status} ${body.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

// ------------------------------------------------------------------ deals --

/** HubSpot's Program enum values, as created on the deal object. */
export type HubSpotProgram =
  | "build_a_dream"
  | "operation_you_matter"
  | "inspiring_minds"
  | "housewarming"
  | "get_on_board"
  | "sixty_seconds_to_give"
  | "facilitation_workshop"
  | "executive_retreat"
  | "executive_coaching"
  | "kits_only"
  | "other";

/** HubSpot program value to the template code in programs/*.json. */
export const PROGRAM_CODES: Partial<Record<HubSpotProgram, string>> = {
  build_a_dream: "BAD",
  inspiring_minds: "IM",
  housewarming: "HW",
  get_on_board: "GOB",
  sixty_seconds_to_give: "60S",
  operation_you_matter: "OYM",
};

export interface HubSpotDeal {
  id: string;
  name: string;
  amount: number | null;
  closedAt: string | null;
  /** YYYY-MM-DD, or null. */
  eventDate: string | null;
  eventDatePending: boolean;
  program: HubSpotProgram | null;
  eventCity: string | null;
  venueName: string | null;
  /** "HH:MM" 24-hour, or null. */
  eventStartTime: string | null;
  charityPartner: string | null;
  attendeeCount: number | null;
  description: string | null;
  nextStep: string | null;
}

const DEAL_PROPERTIES = [
  "dealname",
  "amount",
  "closedate",
  "event_date",
  "event_date_pending",
  "program",
  "event_city",
  "venue_name",
  "event_start_time",
  "charity_partner",
  "attendee_count",
  "description",
  "hs_next_step",
];

interface SearchPage<P> {
  total: number;
  results: { id: string; properties: P }[];
  paging?: { next?: { after: string } };
}

type RawDeal = Record<string, string | null>;

function text(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  return s ? s : null;
}

function num(v: string | null | undefined): number | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** HubSpot date properties arrive as YYYY-MM-DD; datetimes as ISO. Keep the day. */
function day(v: string | null | undefined): string | null {
  const s = text(v);
  if (!s) return null;
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

/** Accept "13:00", "1:00 PM", "1pm"; return "HH:MM" or null. */
function clockTime(v: string | null | undefined): string | null {
  const s = text(v);
  if (!s) return null;
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const mm = m[2] ?? "00";
  const ap = m[3]?.toLowerCase();
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  if (h > 23 || Number(mm) > 59) return null;
  return `${String(h).padStart(2, "0")}:${mm}`;
}

export function parseDeal(id: string, p: RawDeal): HubSpotDeal {
  const program = text(p.program) as HubSpotProgram | null;
  return {
    id,
    name: text(p.dealname) ?? `Deal ${id}`,
    amount: num(p.amount),
    closedAt: text(p.closedate),
    eventDate: day(p.event_date),
    eventDatePending: (p.event_date_pending ?? "") === "true",
    program,
    eventCity: text(p.event_city),
    venueName: text(p.venue_name),
    eventStartTime: clockTime(p.event_start_time),
    charityPartner: text(p.charity_partner),
    attendeeCount: num(p.attendee_count),
    description: text(p.description),
    nextStep: text(p.hs_next_step),
  };
}

/** Every deal in the Closed Won stage of the default pipeline. */
export async function fetchClosedWonDeals(): Promise<HubSpotDeal[]> {
  const out: HubSpotDeal[] = [];
  let after: string | undefined;
  do {
    const page = await hs<SearchPage<RawDeal>>("/crm/v3/objects/deals/search", {
      method: "POST",
      body: JSON.stringify({
        filterGroups: [
          { filters: [{ propertyName: "dealstage", operator: "EQ", value: "closedwon" }] },
        ],
        properties: DEAL_PROPERTIES,
        sorts: [{ propertyName: "closedate", direction: "DESCENDING" }],
        limit: 100,
        ...(after ? { after } : {}),
      }),
    });
    for (const r of page.results) out.push(parseDeal(r.id, r.properties));
    after = page.paging?.next?.after;
  } while (after);
  return out;
}

// --------------------------------------------------------------- contacts --

export interface HubSpotContact {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  title: string | null;
  company: string | null;
}

interface AssocPage {
  results: { toObjectId: number }[];
  paging?: { next?: { after: string } };
}

async function associatedIds(fromType: string, id: string, toType: string): Promise<string[]> {
  const ids: string[] = [];
  let after: string | undefined;
  do {
    const q = after ? `?after=${encodeURIComponent(after)}&limit=500` : "?limit=500";
    const page = await hs<AssocPage>(`/crm/v4/objects/${fromType}/${id}/associations/${toType}${q}`);
    for (const r of page.results) ids.push(String(r.toObjectId));
    after = page.paging?.next?.after;
  } while (after);
  return ids;
}

interface BatchRead<P> {
  results: { id: string; properties: P }[];
}

async function batchRead<P>(objectType: string, ids: string[], properties: string[]): Promise<{ id: string; properties: P }[]> {
  const out: { id: string; properties: P }[] = [];
  // HubSpot caps batch reads at 100 ids.
  for (let i = 0; i < ids.length; i += 100) {
    const slice = ids.slice(i, i + 100);
    const page = await hs<BatchRead<P>>(`/crm/v3/objects/${objectType}/batch/read`, {
      method: "POST",
      body: JSON.stringify({ properties, inputs: slice.map((id) => ({ id })) }),
    });
    out.push(...page.results);
  }
  return out;
}

export async function fetchDealContacts(dealId: string): Promise<HubSpotContact[]> {
  const ids = await associatedIds("deals", dealId, "contacts");
  if (ids.length === 0) return [];
  const rows = await batchRead<Record<string, string | null>>("contacts", ids, [
    "firstname",
    "lastname",
    "email",
    "phone",
    "mobilephone",
    "jobtitle",
    "company",
  ]);
  return rows.map(({ id, properties: p }) => ({
    id,
    firstName: text(p.firstname),
    lastName: text(p.lastname),
    email: text(p.email),
    phone: text(p.phone) ?? text(p.mobilephone),
    title: text(p.jobtitle),
    company: text(p.company),
  }));
}

// --------------------------------------------------------------- activity --

export interface HubSpotActivity {
  id: string;
  kind: "email" | "note" | "meeting";
  occurredAt: string;
  direction: string | null;
  subject: string | null;
  from: string | null;
  to: string | null;
  body: string | null;
}

/** Strip HubSpot's HTML note bodies down to readable text. */
function plain(html: string | null | undefined): string | null {
  if (!html) return null;
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Logged emails, notes and meetings on a deal, newest first, capped so a deal
 * with a long history does not turn the sync into a crawl. Email bodies need
 * the sales-email-read scope; without it HubSpot answers 403 and the sync run
 * records that, naming the scope.
 */
export async function fetchDealActivity(dealId: string, cap = 40): Promise<HubSpotActivity[]> {
  const [emailIds, noteIds, meetingIds] = await Promise.all([
    associatedIds("deals", dealId, "emails"),
    associatedIds("deals", dealId, "notes"),
    associatedIds("deals", dealId, "meetings"),
  ]);

  const [emails, notes, meetings] = await Promise.all([
    emailIds.length
      ? batchRead<Record<string, string | null>>("emails", emailIds, [
          "hs_timestamp",
          "hs_email_subject",
          "hs_email_text",
          "hs_email_direction",
          "hs_email_from_email",
          "hs_email_to_email",
        ])
      : [],
    noteIds.length
      ? batchRead<Record<string, string | null>>("notes", noteIds, ["hs_timestamp", "hs_note_body"])
      : [],
    meetingIds.length
      ? batchRead<Record<string, string | null>>("meetings", meetingIds, [
          "hs_timestamp",
          "hs_meeting_title",
          "hs_meeting_body",
          "hs_internal_meeting_notes",
          "hs_meeting_start_time",
        ])
      : [],
  ]);

  const out: HubSpotActivity[] = [];
  for (const { id, properties: p } of emails) {
    out.push({
      id,
      kind: "email",
      occurredAt: p.hs_timestamp ?? "",
      direction: text(p.hs_email_direction),
      subject: text(p.hs_email_subject),
      from: text(p.hs_email_from_email),
      to: text(p.hs_email_to_email),
      body: text(p.hs_email_text),
    });
  }
  for (const { id, properties: p } of notes) {
    out.push({
      id,
      kind: "note",
      occurredAt: p.hs_timestamp ?? "",
      direction: null,
      subject: null,
      from: null,
      to: null,
      body: plain(p.hs_note_body),
    });
  }
  for (const { id, properties: p } of meetings) {
    out.push({
      id,
      kind: "meeting",
      occurredAt: p.hs_meeting_start_time ?? p.hs_timestamp ?? "",
      direction: null,
      subject: text(p.hs_meeting_title),
      from: null,
      to: null,
      body: plain(p.hs_meeting_body) ?? plain(p.hs_internal_meeting_notes),
    });
  }

  return out
    .filter((a) => a.occurredAt)
    .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1))
    .slice(0, cap);
}
