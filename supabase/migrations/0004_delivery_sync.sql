-- 0004: what the HubSpot pull and the exception dashboard need.
--
-- Three ideas:
--
-- 1. A closed deal may legitimately have no date yet. Before this migration
--    delivery_date was NOT NULL, so the only way to record such a deal was to
--    invent a date, which is worse than no record. delivery_date becomes
--    nullable, guarded so that a null date must be flagged date_pending. The
--    dashboard shows a pending engagement loudly; it never disappears.
--
-- 2. HubSpot is the source of the sale; this database is the source of the
--    delivery. The sync copies identity (client, program, date, city, counts)
--    and context (contacts, logged email) one way, keyed on hubspot_deal_id,
--    and never writes back. Every sync records a sync_runs row, so a failed or
--    stale pull is a visible exception rather than a dashboard that looks fine.
--
-- 3. Materials are the thing no spreadsheet tracked: what is needed, ordered,
--    shipped, arrived, packed. Each row carries its own state and tracking
--    number. Contractors can edit them because contractors do the ordering.
--
-- Idempotent where Postgres allows it. Safe to re-run.

-- ------------------------------------------------------- engagements ----

alter table engagements alter column delivery_date drop not null;
alter table engagements alter column program_id drop not null;

alter table engagements
  add column if not exists date_pending       boolean not null default false,
  add column if not exists event_city         text,
  add column if not exists attendee_count     integer,
  add column if not exists charity_partner    text,
  add column if not exists charity_confirmed  boolean not null default false,
  add column if not exists lead_name          text,
  -- Raw HubSpot values kept for reference and for programs with no template.
  add column if not exists hubspot_program    text,
  add column if not exists hubspot_amount     numeric(12, 2),
  add column if not exists hubspot_closed_at  timestamptz,
  add column if not exists hubspot_synced_at  timestamptz,
  add column if not exists sales_notes        text;

comment on column engagements.date_pending is
  'True when the deal is closed but no delivery date is agreed. delivery_date may be null only while this is true.';
comment on column engagements.lead_name is
  'Who runs the delivery on the day. Null is an exception on the dashboard.';
comment on column engagements.sales_notes is
  'The HubSpot deal description, copied in so contractors see what sales learned.';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.engagements'::regclass
      and conname  = 'engagements_date_or_pending'
  ) then
    alter table engagements
      add constraint engagements_date_or_pending
      check (delivery_date is not null or date_pending);
  end if;
end $$;

-- Owner-only fee moves here from the sync as well; the table already exists.
-- hubspot_amount above is the same number, but it is on the engagements row,
-- which contractors can read. So it must not be. Drop it again: the fee lives
-- only in engagement_financials, where RLS keeps it owner-only.
alter table engagements drop column if exists hubspot_amount;

-- ---------------------------------------------------------- contacts ----

create table if not exists engagement_contacts (
  id                 uuid primary key default gen_random_uuid(),
  engagement_id      uuid not null references engagements on delete cascade,
  kind               text not null default 'client'
                     check (kind in ('client', 'venue', 'charity', 'crew', 'vendor', 'other')),
  name               text not null,
  email              text,
  phone              text,
  title              text,
  organization       text,
  is_primary         boolean not null default false,
  notes              text,
  hubspot_contact_id text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Not a partial index: PostgREST upserts name the columns and cannot supply a
-- predicate, so ON CONFLICT must match a plain unique index. Nulls are
-- distinct, so hand-typed contacts (no HubSpot id) are unaffected.
create unique index if not exists engagement_contacts_hubspot_uniq
  on engagement_contacts (engagement_id, hubspot_contact_id);

comment on table engagement_contacts is
  'People a contractor needs to reach: client, venue, charity, crew. Client contacts come from HubSpot; the rest are typed here.';

-- ---------------------------------------------------------- activity ----

-- Logged email and notes copied from HubSpot so a contractor can read the
-- thread without a HubSpot seat. Read-only in the app.
create table if not exists engagement_activity (
  id            uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references engagements on delete cascade,
  hubspot_id    text not null,
  kind          text not null check (kind in ('email', 'note', 'meeting', 'call')),
  occurred_at   timestamptz not null,
  direction     text,
  subject       text,
  from_address  text,
  to_address    text,
  body          text,
  created_at    timestamptz not null default now(),
  unique (engagement_id, hubspot_id)
);

create index if not exists engagement_activity_time
  on engagement_activity (engagement_id, occurred_at desc);

-- --------------------------------------------------------- materials ----

do $$
begin
  if not exists (select 1 from pg_type where typname = 'material_state') then
    create type material_state as enum
      ('needed', 'ordered', 'shipped', 'arrived', 'packed', 'on_site', 'na');
  end if;
end $$;

create table if not exists engagement_materials (
  id              uuid primary key default gen_random_uuid(),
  engagement_id   uuid not null references engagements on delete cascade,
  -- Set when the row came from the program's quantity table, so regeneration
  -- updates the quantity in place instead of adding a duplicate.
  source_key      text,
  item            text not null,
  quantity        numeric(12, 2),
  unit            text,
  vendor          text,
  state           material_state not null default 'needed',
  needed_by       date,
  order_date      date,
  tracking_number text,
  carrier         text,
  tracking_url    text,
  cost            numeric(12, 2),
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- Plain unique index for the same reason as above; nulls are distinct.
create unique index if not exists engagement_materials_source_uniq
  on engagement_materials (engagement_id, source_key);

create index if not exists engagement_materials_state
  on engagement_materials (engagement_id, state);

comment on table engagement_materials is
  'Every physical thing the delivery needs, with its own procurement state and tracking number.';

-- --------------------------------------------------------- sync runs ----

create table if not exists sync_runs (
  id          uuid primary key default gen_random_uuid(),
  source      text not null default 'hubspot',
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  status      text not null default 'running'
              check (status in ('running', 'ok', 'failed')),
  deals_seen  integer not null default 0,
  created     integer not null default 0,
  updated     integer not null default 0,
  skipped     integer not null default 0,
  error       text,
  detail      jsonb not null default '[]'::jsonb,
  run_by      uuid references profiles on delete set null
);

create index if not exists sync_runs_started on sync_runs (started_at desc);

comment on table sync_runs is
  'One row per HubSpot pull. The dashboard reads the latest; a failed or stale row is itself an exception.';

-- -------------------------------------------------------- updated_at ----

create or replace function set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists engagement_contacts_touch on engagement_contacts;
create trigger engagement_contacts_touch
  before update on engagement_contacts
  for each row execute function set_updated_at();

drop trigger if exists engagement_materials_touch on engagement_materials;
create trigger engagement_materials_touch
  before update on engagement_materials
  for each row execute function set_updated_at();

-- ----------------------------------------------------------------- RLS ----

alter table engagement_contacts  enable row level security;
alter table engagement_activity  enable row level security;
alter table engagement_materials enable row level security;
alter table sync_runs            enable row level security;

-- contacts: assigned contractors read and may add or edit the people they
-- deal with (venue, charity, crew). Only the owner deletes.
drop policy if exists contacts_read on engagement_contacts;
create policy contacts_read on engagement_contacts
  for select using (is_owner() or is_assigned(engagement_id));
drop policy if exists contacts_contractor_insert on engagement_contacts;
create policy contacts_contractor_insert on engagement_contacts
  for insert with check (is_assigned(engagement_id));
drop policy if exists contacts_contractor_update on engagement_contacts;
create policy contacts_contractor_update on engagement_contacts
  for update using (is_assigned(engagement_id)) with check (is_assigned(engagement_id));
drop policy if exists contacts_owner_write on engagement_contacts;
create policy contacts_owner_write on engagement_contacts
  for all using (is_owner()) with check (is_owner());

-- activity: read if assigned; written only by the sync, as the owner.
drop policy if exists activity_read on engagement_activity;
create policy activity_read on engagement_activity
  for select using (is_owner() or is_assigned(engagement_id));
drop policy if exists activity_owner_write on engagement_activity;
create policy activity_owner_write on engagement_activity
  for all using (is_owner()) with check (is_owner());

-- materials: contractors do the ordering, so they read, add and update.
drop policy if exists materials_read on engagement_materials;
create policy materials_read on engagement_materials
  for select using (is_owner() or is_assigned(engagement_id));
drop policy if exists materials_contractor_insert on engagement_materials;
create policy materials_contractor_insert on engagement_materials
  for insert with check (is_assigned(engagement_id));
drop policy if exists materials_contractor_update on engagement_materials;
create policy materials_contractor_update on engagement_materials
  for update using (is_assigned(engagement_id)) with check (is_assigned(engagement_id));
drop policy if exists materials_owner_write on engagement_materials;
create policy materials_owner_write on engagement_materials
  for all using (is_owner()) with check (is_owner());

-- sync runs: owner only. Contractors are not shown sync state.
drop policy if exists sync_runs_owner_only on sync_runs;
create policy sync_runs_owner_only on sync_runs
  for all using (is_owner()) with check (is_owner());

revoke all on engagement_activity from anon;
revoke all on sync_runs from anon;

-- The P&L view selects delivery_date; a nullable column changes nothing there.
