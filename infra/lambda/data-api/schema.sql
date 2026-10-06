-- Loads4Less office app — Phase 1 schema
--
-- Mirrors the current mockup's data shape (src/App.jsx) closely rather than
-- the fully-normalized Contacts/Addresses model from the architecture doc
-- (Section 2) — that split is a deliberate later step once there's a real
-- need for multiple contacts/addresses per client. Flat fields here keep
-- the API a straightforward match for the existing UI.
--
-- Idempotent throughout (IF NOT EXISTS everywhere) so re-running this to
-- pick up new tables never fails on ones that already exist — see
-- infra/terraform/README.md for how this actually gets applied (there's no
-- direct network path to run this with psql, by design).

create extension if not exists "pgcrypto";

create table if not exists clients (
    id                uuid primary key default gen_random_uuid(),
    type              text not null check (type in ('Organisation', 'Individual')),
    name              text not null,
    contact_name      text,
    phone             text,
    email             text,
    billing_address   text,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now()
);

-- Job ids follow the mockup's human-readable "JL-####" format rather than a
-- uuid, since they're shown to staff/clients directly (quote refs, etc).
create sequence if not exists jobs_id_seq start 2000;

create table if not exists jobs (
    id                text primary key default ('JL-' || nextval('jobs_id_seq')),
    client_id         uuid not null references clients(id) on delete cascade,
    title             text not null,
    from_address      text,
    to_address        text,
    job_date          date,
    time_window       text,
    notes             text,
    -- 1=Survey 2=Quote 3=Scheduled 4=In Progress 5=Invoiced 6=Closed
    stage             smallint not null default 1 check (stage between 1 and 6),
    cubic_ft          numeric(10, 2),
    crew              text,
    vehicle           text,
    quote_total       numeric(10, 2),
    deposit_paid      numeric(10, 2) default 0,
    quote_version     integer not null default 1,
    invoice_total     numeric(10, 2),
    paid              boolean not null default false,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now()
);

-- Added after the table already existed in deployed environments — the
-- CREATE TABLE above only takes effect on a fresh database.
alter table jobs add column if not exists notes text;

-- Separate from `stage`: stage 2 ("Quote") covers everything from drafting
-- through the client's decision, and a job only reaches stage 3
-- ("Scheduled") once that decision is "accepted" — see QuoteView in
-- src/App.jsx, the only place stage 2->3 happens.
alter table jobs add column if not exists quote_status text not null default 'draft' check (quote_status in ('draft', 'sent', 'accepted', 'declined'));

-- Survey/quote photos — URLs into the public photos S3 bucket
-- (infra/terraform/photos.tf), not the images themselves. Shown on the
-- Survey and Quote screens (src/App.jsx) alongside the inventory they
-- support. No upload UI yet, so nothing writes this except the office app's
-- own PATCH /jobs/{jobId} — populated by hand (aws s3 cp + a PATCH) until
-- there's a real upload flow.
alter table jobs add column if not exists photo_urls text[] not null default '{}';

create index if not exists jobs_client_id_idx on jobs (client_id);

-- Survey inventory (room / item / qty / cubic ft) feeding the quote — the
-- mockup hardcodes this in the UI today; this table is what makes the
-- cubic-ft quote actually computed from real captured data.
create table if not exists job_inventory_items (
    id                uuid primary key default gen_random_uuid(),
    job_id            text not null references jobs(id) on delete cascade,
    room              text not null,
    item_name         text not null,
    qty               integer not null default 1,
    cubic_ft          numeric(10, 2) not null default 0,
    notes             text,
    created_at        timestamptz not null default now()
);

create index if not exists job_inventory_items_job_id_idx on job_inventory_items (job_id);

-- How this item gets packed, not just whether it's on the truck: 'none'
-- (moved as-is, no wrapping needed — most furniture), 'self_packed' (the
-- client boxes it themselves — the crew doesn't budget time or materials
-- for it), 'fragile' (crew-wrapped — mirrors, pictures, glass). Feeds crew
-- prep and the client-facing quote breakdown alike, so it lives on the item
-- itself rather than as a job-level flag like the existing flat "Full
-- packing materials" quote modifier (see QuoteView).
alter table job_inventory_items add column if not exists packing_category text not null default 'none' check (packing_category in ('none', 'self_packed', 'fragile'));

-- Manual checklist state for the surveyor's "Copy to MoveMan" workflow —
-- there's no MoveMan API yet, so a surveyor copies each item's text by hand
-- and drags it into the MoveManPanel once pasted. Lives on the item (not
-- client-side state) so the checklist survives a refresh, a lost
-- connection, or picking a survey back up the next day.
alter table job_inventory_items add column if not exists copied_to_moveman boolean not null default false;

-- Room-tagged survey photos — separate from jobs.photo_urls (still there,
-- untouched, holding whatever was attached before this table existed:
-- lead-sourced photos, anything added without a room in mind). This is
-- what AiRoomScanner writes to going forward, since knowing "these 3
-- photos are the kitchen" is the whole point of showing photos back next
-- to the room they're actually of, not just a flat pile per job.
create table if not exists job_photos (
    id         uuid primary key default gen_random_uuid(),
    job_id     text not null references jobs(id) on delete cascade,
    room       text not null,
    url        text not null,
    created_at timestamptz not null default now()
);

create index if not exists job_photos_job_id_idx on job_photos (job_id);

-- Which of a room's photos (job_photos.url values, denormalized — same
-- style as jobs.photo_urls rather than a join table) actually show a
-- given item, per Bedrock's own photo_indices on report_inventory
-- (survey-ai/index.mjs). Empty for hand-typed items, which were never
-- backed by a photo in the first place. Lets the Survey screen's
-- items-by-photo toggle group each item under the photo(s) it came from
-- instead of just a flat list.
alter table job_inventory_items add column if not exists photo_urls text[] not null default '{}';

-- One row per quote edit — immutable, matches the "keep history stored
-- against the quote, and by whom" requirement in the architecture doc.
create table if not exists quote_history (
    id                uuid primary key default gen_random_uuid(),
    job_id            text not null references jobs(id) on delete cascade,
    version           integer not null,
    who               text not null,
    change_description text not null,
    changed_at        timestamptz not null default now()
);

create index if not exists quote_history_job_id_idx on quote_history (job_id);

-- Crew 9-stage lifecycle log — written by the crew app (Phase 2), read by
-- the office app's live tracker and the client portal (Phase 3). Present
-- now so the office app's tracker screen has something real to read.
create table if not exists job_events (
    id                uuid primary key default gen_random_uuid(),
    job_id            text not null references jobs(id) on delete cascade,
    -- 0-8, index into the 9 crew lifecycle steps
    step              smallint not null check (step between 0 and 8),
    event_time        timestamptz,
    who               text,
    note              text,
    flag              boolean not null default false,
    status            text not null default 'pending' check (status in ('done', 'current', 'pending')),
    created_at        timestamptz not null default now()
);

create index if not exists job_events_job_id_idx on job_events (job_id);

-- Cross-cutting audit log per architecture doc Section 2: every mutation to
-- Client/Quote/Job/Invoice records who/when/what changed.
create table if not exists audit_log (
    id                uuid primary key default gen_random_uuid(),
    entity_type       text not null,
    entity_id         text not null,
    action            text not null,
    actor             text not null,
    changed_at        timestamptz not null default now(),
    before_data        jsonb,
    after_data         jsonb
);

create index if not exists audit_log_entity_idx on audit_log (entity_type, entity_id);

-- Public marketing-site enquiries land here, not in `clients` — this table
-- is reachable from an unauthenticated public API route, so it's kept
-- entirely separate from the table office staff trust for real client
-- records. Office staff review and convert a lead into a proper Client
-- manually (matches architecture doc Section 8's "human-in-the-loop"
-- requirement) — nothing here writes to `clients` automatically.
--
-- Base columns only in the CREATE — new fields arrive via ADD COLUMN IF
-- NOT EXISTS below so re-running this never drops real enquiry data that's
-- already come in, the way a DROP+CREATE would.
create table if not exists leads (
    id                uuid primary key default gen_random_uuid(),
    email             text,
    phone             text,
    notes             text,
    status            text not null default 'new' check (status in ('new', 'contacted', 'converted', 'discarded')),
    source            text not null default 'public_site',
    created_at        timestamptz not null default now()
);

-- Contact details
alter table leads add column if not exists title text;
alter table leads add column if not exists first_name text;
alter table leads add column if not exists surname text;
alter table leads add column if not exists mobile text;

-- Move details
alter table leads add column if not exists service_type text;
alter table leads add column if not exists moving_date text;
alter table leads add column if not exists packing_service boolean;
alter table leads add column if not exists packing_materials boolean;
alter table leads add column if not exists dismantle_reassembly boolean;
alter table leads add column if not exists enquiry_source text;

-- Pickup address
alter table leads add column if not exists pickup_address1 text;
alter table leads add column if not exists pickup_address2 text;
alter table leads add column if not exists pickup_postcode text;
alter table leads add column if not exists pickup_property_type text;
alter table leads add column if not exists pickup_bedrooms text;
alter table leads add column if not exists pickup_access text;
alter table leads add column if not exists pickup_parking text;

-- Delivery address
alter table leads add column if not exists delivery_address1 text;
alter table leads add column if not exists delivery_address2 text;
alter table leads add column if not exists delivery_postcode text;
alter table leads add column if not exists delivery_property_type text;
alter table leads add column if not exists delivery_access text;
alter table leads add column if not exists delivery_parking text;
alter table leads add column if not exists delivery_date text;

-- Survey preference + consent
alter table leads add column if not exists survey_type text;
alter table leads add column if not exists gdpr_consent boolean not null default false;

-- Photos attached to the enquiry itself (client-submitted room photos) —
-- same public photos bucket and "no upload UI yet" caveat as jobs.photo_urls
-- above. Carried across on conversion (see convertLead) so a job created
-- from this lead starts with them already attached.
alter table leads add column if not exists photo_urls text[] not null default '{}';

-- Superseded by the more specific columns above.
alter table leads drop column if exists name;
alter table leads drop column if exists from_postcode;
alter table leads drop column if exists to_postcode;
alter table leads drop column if exists move_date;

-- Set together, in the same transaction, when a lead is converted — see
-- the /leads/{id}/convert handler in infra/lambda/data-api/index.mjs.
-- Nullable FKs rather than a join table: a lead converts at most once.
alter table leads add column if not exists converted_client_id uuid references clients(id);
alter table leads add column if not exists converted_job_id text references jobs(id);

create index if not exists leads_status_idx on leads (status);

-- Client communication log — every email, SMS, call, or general note
-- logged against a client, optionally tied to a specific job (one client
-- can have several concurrent jobs, and staff often want to know which
-- move a call was about). Append-only like quote_history/audit_log
-- elsewhere in this schema: no update/delete routes, since a call log is
-- itself a record of what happened, not something to revise after the
-- fact.
create table if not exists client_interactions (
    id                uuid primary key default gen_random_uuid(),
    client_id         uuid not null references clients(id) on delete cascade,
    job_id            text references jobs(id) on delete set null,
    type              text not null check (type in ('email', 'sms', 'call', 'note')),
    direction         text not null default 'outbound' check (direction in ('outbound', 'inbound')),
    subject           text,
    notes             text,
    outcome           text,
    occurred_at       timestamptz not null default now(),
    created_by        text not null,
    created_at        timestamptz not null default now()
);

create index if not exists client_interactions_client_id_idx on client_interactions (client_id, occurred_at desc);

-- Threading — lets the UI nest a reply under the exact message it replied
-- to (a staircase of boxes, each one level further in than its parent),
-- not just lump every reply under a shared thread flag. message_id is the
-- RFC 5322 Message-ID (angle brackets included, as it appears in the
-- actual header) of a message this app itself sent or received;
-- in_reply_to is the Message-ID it was replying to, straight off the
-- inbound email's own In-Reply-To/References header. parent_id is the
-- resolved result — the specific interaction this one is a reply to, null
-- if it's the start of a conversation (see data-api's findParentId, which
-- falls back to matching on normalized subject when there's no header to
-- go on, e.g. a manually logged interaction). The UI walks this chain
-- itself to work out both grouping and indent depth — nothing here
-- precomputes either.
alter table client_interactions add column if not exists message_id text;
alter table client_interactions add column if not exists in_reply_to text;
-- Superseded by parent_id below — grouping by "does this share a root
-- with something else" turned out not to be what was wanted; depth
-- matters too, which only the direct parent can give you.
alter table client_interactions drop column if exists thread_id;
alter table client_interactions add column if not exists parent_id uuid references client_interactions(id) on delete set null;

create index if not exists client_interactions_message_id_idx on client_interactions (client_id, message_id);
create index if not exists client_interactions_parent_id_idx on client_interactions (parent_id);

-- Client portal (Phase 3) — a client never gets a Cognito account by
-- self-signup alone; email verification only proves they own an inbox, not
-- that they're *this* client. An invite row is the actual authorization: a
-- high-entropy token, emailed to the address already on file for a job the
-- office just sent a quote for (see the office app's saveQuote), that must
-- be presented once to link a freshly-confirmed ciam Cognito account to a
-- client record. A Cognito signup with no matching unclaimed invite is a
-- dead end: it never reaches any client data, since the ciam-authed
-- /portal/* routes in infra/lambda/data-api/index.mjs all resolve the
-- caller's client_id via client_portal_users, never from the URL.
create table if not exists client_portal_invites (
    id                uuid primary key default gen_random_uuid(),
    token             text not null unique,
    client_id         uuid not null references clients(id) on delete cascade,
    job_id            text references jobs(id) on delete set null,
    email             text not null,
    status            text not null default 'pending' check (status in ('pending', 'claimed', 'expired')),
    expires_at        timestamptz not null,
    claimed_at        timestamptz,
    created_at        timestamptz not null default now()
);

create index if not exists client_portal_invites_token_idx on client_portal_invites (token);

-- One row per confirmed portal login. cognito_sub (not email) is the
-- primary key deliberately: it's the one thing that can't be spoofed by a
-- caller, since it comes from the ciam JWT authorizer's verified claims,
-- never from request input.
create table if not exists client_portal_users (
    cognito_sub       text primary key,
    client_id         uuid not null references clients(id) on delete cascade,
    email             text not null,
    created_at        timestamptz not null default now()
);

create index if not exists client_portal_users_client_id_idx on client_portal_users (client_id);
