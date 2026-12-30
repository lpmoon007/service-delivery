# Track 1 deploy: the delivery board

Order matters. Each step is reversible except the migration, which only adds.

## 1. Database (Supabase SQL editor, project fklfyoivcpdopjasjueu)

Run, in order, pasting each file whole:

1. `supabase/migrations/0004_delivery_sync.sql`
2. `supabase/seed/0003_programs.sql`

0004 makes `delivery_date` and `program_id` nullable, adds the engagement
fields the pull writes (city, attendee count, charity partner, lead, sales
notes), and creates `engagement_contacts`, `engagement_activity`,
`engagement_materials` and `sync_runs` with row-level security. The seed
upserts all six templates, Operation You Matter included.

Check: `select count(*) from programs;` returns 6.

## 2. HubSpot private app

Settings, Integrations, Private Apps, Create. Scopes, read only:

```
crm.objects.deals.read
crm.objects.contacts.read
crm.objects.companies.read
sales-email-read
```

Copy the token (`pat-na2-...`). It is already saved as a network secret for
the cloud session; Vercel needs its own copy.

## 3. Vercel environment variables (Production)

| Name | Value | Used by |
|---|---|---|
| `HUBSPOT_PRIVATE_APP_TOKEN` | the token from step 2 | the board button and the digest |
| `SUPABASE_SECRET_KEY` | Supabase, Settings, API Keys, secret key | the digest only |
| `CRON_SECRET` | `openssl rand -hex 32` | protects `/api/digest` |
| `RESEND_API_KEY` | from resend.com, optional | digest email |
| `DIGEST_TO` | your address, optional | digest email |
| `DIGEST_FROM` | a verified Resend sender, optional | digest email |

Without the three Resend values the digest route still runs the pull and
returns the exception list as JSON; it just sends nothing.

## 4. Deploy

Push the branch. Vercel builds; `vercel.json` registers the daily cron.

## 5. First pull

Sign in at delivery.belegendary.org, press **Pull closed deals from HubSpot**.
Expected on the first run, given HubSpot as of 2026-12-30:

- 11 Closed Won deals seen. Champion Iron (no program, no date) and Event
  Collective (`facilitation_workshop`, no template) appear under "Needs a
  human" as red. Sciens appears red for no program.
- The five engagements the old seed created are matched by deal id and
  updated in place; all five are past-dated and get marked delivered, so they
  leave the board. Cologix was seeded as Build A Dream though it was Inspiring
  Minds; it is history now and is left alone.
- Gates Ag One (2026-12-10) is also past and marked delivered.
- Acumetis (Jan 13), Event Producers (Jan 22), NECO (Feb 6) and Sciens
  (Apr 22) are the live board. Acumetis and Event Producers get Build A Dream
  timelines if their required parameters resolve: `participants` comes from the
  deal, `teams`, `beneficiaries` and `beneficiary_org` do not. Expect "No
  timeline" on those two until you fill the parameters on the edit page.
  The exception list says so.
- NECO gets an Operation You Matter timeline only if `event_start` is set.
  Set **Event start time** to `14:30` on the NECO deal and `13:00` on Acumetis
  in HubSpot (the pull reads it), or type it on each edit page.

Then set **Lead** on each live engagement, and tick **Charity partner
confirmed** only when it is confirmed in writing.

## 6. Test the digest once

```
curl -s "https://delivery.belegendary.org/api/digest?key=$CRON_SECRET&send=0" | head -c 2000
```

`send=0` suppresses email; `sync=0` skips the pull.

## 7. Afterwards

Remove or rotate the Supabase secret key saved on the cloud environment's
network secrets. It was only needed to inspect the database during the build.

## What to correct after the first delivery

Operation You Matter: `kits_per_team`, the facilitator ratio, the materials
lead time (-21 days) and the children's arrival offset (-25 minutes) are
guesses. The template's `source` field says so. Fix them in
`programs/operation-you-matter.json`, run `npm run seed:sql`, re-run the seed,
then **Regenerate** the engagement.
