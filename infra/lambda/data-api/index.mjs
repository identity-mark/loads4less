// Loads4Less office-app API — Clients/Jobs data Lambda.
//
// Split out from the Cognito user-management Lambda (../users-api) because
// this one needs a real Postgres connection (standard RDS, not Aurora — see
// infra/terraform/database.tf for why) and therefore has to run inside the
// VPC. It talks to nothing else — no internet access, no NAT Gateway, since
// RDS is reachable directly within the VPC and CloudWatch Logs delivery
// doesn't go through the function's VPC networking at all. The Cognito
// Lambda has no such requirement, so it stays outside the VPC, unchanged.
//
// Auth: every route runs behind one of three API Gateway authorizer setups
// (api_gateway.tf) — office JWT (staff), ciam JWT (client portal logins,
// `/portal/*`), or none at all (the small set of deliberately public
// routes: the enquiry form and the portal invite lookup). Only the
// `/portal/*` handlers read the caller's identity from the JWT claims
// themselves (getClaims below) — everywhere else, "this route was
// reachable at all" already is the authorization.

import pg from "pg";
import { Signer } from "@aws-sdk/rds-signer";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

const { DB_HOST, DB_PORT, DB_NAME, DB_USER, AWS_REGION, INTERNAL_EMAIL_SECRET } = process.env;

// RDS IAM database authentication: instead of a stored password (RDS
// rotates the master one on its own schedule, which used to leave this
// Lambda holding a stale copy), each new connection presents a short-lived
// token signed from this Lambda's own IAM role. Signing is local — no
// network call — so it works without a NAT or VPC endpoint.
const signer = new Signer({
  hostname: DB_HOST,
  port: Number(DB_PORT || 5432),
  username: DB_USER,
  region: AWS_REGION,
});

// Reused across warm invocations of the same execution environment — a
// fresh TCP+TLS handshake to RDS on every request would be wasteful.
// max: 1 because a single Lambda execution environment only ever runs one
// invocation at a time; this isn't a general-purpose connection pool.
const pool = new pg.Pool({
  host: DB_HOST,
  port: Number(DB_PORT || 5432),
  database: DB_NAME,
  user: DB_USER,
  password: () => signer.getAuthToken(),
  max: 1,
  idleTimeoutMillis: 0,
  // Encrypts the connection. Not validating against RDS's CA bundle here
  // (rejectUnauthorized: false) is a deliberate Phase 1 shortcut, not an
  // oversight — see infra/terraform/README.md's production checklist.
  ssl: { rejectUnauthorized: false },
});

async function query(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows;
}

function json(statusCode, body) {
  if (body === null) return { statusCode };
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
  return JSON.parse(raw);
}

// -- Route handlers -------------------------------------------------------

async function listClients() {
  const clients = await query(
    `select id, type, name, contact_name, phone, email, billing_address, created_at
     from clients order by created_at desc`
  );
  // quote_status and updated_at added for the office dashboard/diary
  // (needs to flag stale sent-quotes and know when a job last moved)
  // without every one of them needing a full getJob() round trip.
  const jobs = await query(
    `select id, client_id, title, stage, job_date, quote_total, invoice_total, paid, quote_status, updated_at
     from jobs order by created_at desc`
  );
  return clients.map((c) => ({
    ...c,
    jobs: jobs.filter((j) => j.client_id === c.id),
  }));
}

async function createClient(body) {
  const rows = await query(
    `insert into clients (type, name, contact_name, phone, email, billing_address)
     values ($1, $2, $3, $4, $5, $6)
     returning id, type, name, contact_name, phone, email, billing_address, created_at`,
    [
      body.type,
      body.name,
      body.contact ?? body.contact_name ?? null,
      body.phone ?? null,
      body.email ?? null,
      body.billingAddress ?? body.billing_address ?? null,
    ]
  );
  return { ...rows[0], jobs: [] };
}

async function getClient(clientId) {
  const clients = await query(
    `select id, type, name, contact_name, phone, email, billing_address, created_at
     from clients where id = $1`,
    [clientId]
  );
  if (clients.length === 0) return null;
  const jobs = await query(`select * from jobs where client_id = $1 order by created_at desc`, [clientId]);
  return { ...clients[0], jobs };
}

function splitName(fullName) {
  const parts = String(fullName || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: parts[0] || "", surname: "" };
  return { firstName: parts.slice(0, -1).join(" "), surname: parts[parts.length - 1] };
}

// Deleting a client is a demotion back to an enquiry, not a pure delete —
// nothing about a real customer relationship just disappears. If the
// client came from a lead (converted_client_id), that lead is reopened
// (status back to 'new', conversion links cleared) rather than deleted
// itself — clearing those links is also what unblocks the client delete
// below, since leads.converted_client_id has no ON DELETE clause of its
// own. If the client was created directly with no originating lead (a
// manually-added client, or one of the AI video survey demos), a fresh
// lead is synthesized from whatever the client/job already had, so
// there's still something to review in Enquiries either way. Cascades
// (jobs, client_interactions, portal invites/users — see schema.sql)
// handle everything else hanging off the client.
async function deleteClient(clientId) {
  const clients = await query(`select * from clients where id = $1`, [clientId]);
  if (clients.length === 0) return false;
  const clientRow = clients[0];

  const existingLeads = await query(`select id from leads where converted_client_id = $1`, [clientId]);
  if (existingLeads.length) {
    await query(
      `update leads set status = 'new', converted_client_id = null, converted_job_id = null where converted_client_id = $1`,
      [clientId]
    );
  } else {
    const jobs = await query(`select * from jobs where client_id = $1 order by created_at asc limit 1`, [clientId]);
    const job = jobs[0];
    const { firstName, surname } = splitName(clientRow.name);
    await query(
      `insert into leads (first_name, surname, email, phone, pickup_address1, delivery_address1, service_type, status, source, notes)
       values ($1, $2, $3, $4, $5, $6, $7, 'new', 'reverted_client', $8)`,
      [
        firstName || clientRow.name,
        surname,
        clientRow.email,
        clientRow.phone,
        job?.from_address || clientRow.billing_address || null,
        job?.to_address || null,
        job?.title || null,
        `Recreated from deleted client "${clientRow.name}".`,
      ]
    );
  }

  await query(`delete from clients where id = $1`, [clientId]);
  return true;
}

async function deleteLead(leadId) {
  await query(`delete from leads where id = $1`, [leadId]);
}

const INTERACTION_TYPES = new Set(["email", "sms", "call", "note"]);
const INTERACTION_DIRECTIONS = new Set(["outbound", "inbound"]);

async function listInteractions(clientId) {
  return query(`select * from client_interactions where client_id = $1 order by occurred_at desc`, [clientId]);
}

// Strips one or more reply/forward prefixes ("Re:", "RE:", "Fwd:", "FW:")
// off the front of a subject, repeatedly — a subject can pick up more than
// one across a back-and-forth ("Re: Re: Fwd: ..."), and a single regex
// pass only ever removes the outermost one.
function normalizeSubject(subject) {
  let s = String(subject || "").trim();
  let prev;
  do {
    prev = s;
    s = s.replace(/^(re|fwd?|fw)\s*:\s*/i, "").trim();
  } while (s !== prev);
  return s.toLowerCase();
}

// Real threading (Message-ID / In-Reply-To) first, since it's exact and
// survives subject edits — falls back to a normalized-subject match for
// anything that never had real email headers to begin with (a manually
// logged interaction, or a reply whose Message-ID didn't round-trip). The
// UI needs the *specific* message this one replies to, not just "which
// conversation" — that's what turns depth into a staircase of indents
// instead of one flat pile of replies under a header. On a subject-only
// fallback match, the most recently occurring candidate is taken as the
// presumed parent (the natural read of "reply to this thread" with no
// header to pin it to one exact message).
async function findParentId(clientId, { inReplyTo, subject }) {
  if (inReplyTo) {
    const rows = await query(
      `select id from client_interactions where client_id = $1 and message_id = $2 limit 1`,
      [clientId, inReplyTo]
    );
    if (rows.length) return rows[0].id;
  }
  if (subject) {
    const normalized = normalizeSubject(subject);
    if (normalized) {
      const candidates = await query(
        `select id, subject from client_interactions
         where client_id = $1 and type = 'email' order by occurred_at asc`,
        [clientId]
      );
      const matches = candidates.filter((c) => normalizeSubject(c.subject) === normalized);
      if (matches.length) return matches[matches.length - 1].id;
    }
  }
  return null;
}

async function addInteraction(clientId, body) {
  if (!body.type || !INTERACTION_TYPES.has(body.type)) {
    throw Object.assign(new Error(`type must be one of ${[...INTERACTION_TYPES].join(", ")}`), { statusCode: 400 });
  }
  const direction = INTERACTION_DIRECTIONS.has(body.direction) ? body.direction : "outbound";
  if (!body.createdBy) {
    throw Object.assign(new Error("createdBy is required"), { statusCode: 400 });
  }
  const subject = body.subject ? String(body.subject).trim().slice(0, 300) : null;
  const parentId = body.type === "email" ? await findParentId(clientId, { inReplyTo: body.inReplyTo, subject }) : null;

  // A reply inherits its parent's job tag when nothing more specific was
  // given — this is what keeps the automated inbound-email pipeline (which
  // has no idea which job a reply is "about", only that it's a reply)
  // showing up in a job's own Communications tab at all. Explicit always
  // wins over inherited, never the other way round.
  let jobId = body.jobId || null;
  if (!jobId && parentId) {
    const parentRows = await query(`select job_id from client_interactions where id = $1`, [parentId]);
    if (parentRows.length) jobId = parentRows[0].job_id;
  }

  const rows = await query(
    `insert into client_interactions (client_id, job_id, type, direction, subject, notes, outcome, occurred_at, created_by, message_id, in_reply_to, parent_id)
     values ($1, $2, $3, $4, $5, $6, $7, coalesce($8, now()), $9, $10, $11, $12)
     returning *`,
    [
      clientId,
      jobId,
      body.type,
      direction,
      subject,
      body.notes ? String(body.notes).trim().slice(0, 2000) : null,
      body.outcome ? String(body.outcome).trim().slice(0, 100) : null,
      body.occurredAt || null,
      body.createdBy,
      body.messageId || null,
      body.inReplyTo || null,
      parentId,
    ]
  );
  return rows[0];
}

async function createJob(clientId, body) {
  // job_date is a real `date` column — "" is invalid input for it (only
  // NULL or a valid date literal), so this normalizes an empty/omitted
  // value to null regardless of what the caller sent, rather than trusting
  // the frontend to always do that itself.
  const jobDate = body.date ?? body.job_date ?? null;
  const rows = await query(
    `insert into jobs (client_id, title, from_address, to_address, job_date, time_window)
     values ($1, $2, $3, $4, $5, $6)
     returning *`,
    [
      clientId,
      body.title,
      body.from ?? body.from_address ?? null,
      body.to ?? body.to_address ?? null,
      jobDate || null,
      body.window ?? body.time_window ?? null,
    ]
  );
  return rows[0];
}

async function getJob(jobId) {
  const jobs = await query(`select * from jobs where id = $1`, [jobId]);
  if (jobs.length === 0) return null;
  const [inventory, events, quoteHistory, photos] = await Promise.all([
    query(`select * from job_inventory_items where job_id = $1 order by room`, [jobId]),
    query(`select * from job_events where job_id = $1 order by step`, [jobId]),
    query(`select * from quote_history where job_id = $1 order by version desc`, [jobId]),
    query(`select * from job_photos where job_id = $1 order by created_at`, [jobId]),
  ]);
  return { ...jobs[0], inventory, events, quoteHistory, photos };
}

// Whitelisted, individually-typed columns only — never build SQL from
// arbitrary client-supplied column names.
const JOB_UPDATABLE_COLUMNS = new Set([
  "stage",
  "cubic_ft",
  "crew",
  "vehicle",
  "quote_total",
  "deposit_paid",
  "quote_version",
  "quote_status",
  "invoice_total",
  "paid",
  "notes",
  "job_date",
  "time_window",
  "photo_urls",
]);

async function updateJob(jobId, body) {
  const sets = [];
  const params = [];
  for (const col of Object.keys(body)) {
    if (!JOB_UPDATABLE_COLUMNS.has(col)) continue;
    params.push(body[col]);
    sets.push(`${col} = $${params.length}`);
  }
  if (sets.length === 0) return getJob(jobId);
  params.push(jobId);
  sets.push("updated_at = now()");
  await query(`update jobs set ${sets.join(", ")} where id = $${params.length}`, params);
  return getJob(jobId);
}

const PACKING_CATEGORIES = new Set(["none", "self_packed", "fragile"]);

async function addInventoryItem(jobId, body) {
  if (!body.room || !body.itemName) {
    throw Object.assign(new Error("room and itemName are required"), { statusCode: 400 });
  }
  const photoUrls = Array.isArray(body.photoUrls)
    ? body.photoUrls.filter((u) => typeof u === "string" && u).slice(0, 6)
    : [];
  const rows = await query(
    `insert into job_inventory_items (job_id, room, item_name, qty, cubic_ft, notes, packing_category, photo_urls)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     returning *`,
    [
      jobId,
      body.room.trim().slice(0, 200),
      body.itemName.trim().slice(0, 200),
      Number.isFinite(body.qty) ? body.qty : 1,
      Number.isFinite(body.cubicFt) ? body.cubicFt : 0,
      body.notes ? String(body.notes).trim().slice(0, 500) : null,
      PACKING_CATEGORIES.has(body.packingCategory) ? body.packingCategory : "none",
      photoUrls,
    ]
  );
  return rows[0];
}

// One row per photo, tagged with the room it was taken in — AiRoomScanner
// calls this with every photoUrl a scan returns (already uploaded to S3 by
// survey-ai; this just records where each one belongs). Bulk insert since
// a scan is 1-6 photos landing together, not one at a time.
async function addJobPhotos(jobId, body) {
  const room = (body.room || "").trim().slice(0, 200);
  const urls = Array.isArray(body.urls) ? body.urls.filter((u) => typeof u === "string" && u).slice(0, 6) : [];
  if (!room || urls.length === 0) {
    throw Object.assign(new Error("room and at least one url are required"), { statusCode: 400 });
  }
  const rows = await query(
    `insert into job_photos (job_id, room, url)
     select $1, $2, u from unnest($3::text[]) as u
     returning *`,
    [jobId, room, urls]
  );
  return rows;
}

// item_name and room aren't editable here: the Survey screen's "wrong item"
// fix is delete-and-re-add, not a rename, so a mis-detected AI item stays
// fully traceable back to what the model actually said rather than
// silently becoming something else. Everything else settable per item
// (qty, cubic_ft, packing_category, copied_to_moveman) is handled below.
async function updateInventoryItem(jobId, itemId, body) {
  const sets = [];
  const params = [];
  if (body.qty !== undefined && Number.isFinite(Number(body.qty))) {
    params.push(Number(body.qty));
    sets.push(`qty = $${params.length}`);
  }
  if (body.cubicFt !== undefined && Number.isFinite(Number(body.cubicFt))) {
    params.push(Number(body.cubicFt));
    sets.push(`cubic_ft = $${params.length}`);
  }
  if (body.packingCategory !== undefined && PACKING_CATEGORIES.has(body.packingCategory)) {
    params.push(body.packingCategory);
    sets.push(`packing_category = $${params.length}`);
  }
  if (body.copiedToMoveman !== undefined) {
    params.push(Boolean(body.copiedToMoveman));
    sets.push(`copied_to_moveman = $${params.length}`);
  }
  if (sets.length === 0) {
    const rows = await query(`select * from job_inventory_items where id = $1 and job_id = $2`, [itemId, jobId]);
    return rows[0] || null;
  }
  params.push(itemId, jobId);
  const rows = await query(
    `update job_inventory_items set ${sets.join(", ")} where id = $${params.length - 1} and job_id = $${params.length} returning *`,
    params
  );
  return rows[0] || null;
}

async function deleteInventoryItem(jobId, itemId) {
  await query(`delete from job_inventory_items where id = $1 and job_id = $2`, [itemId, jobId]);
}

async function addQuoteHistory(jobId, body) {
  if (!body.changeDescription) {
    throw Object.assign(new Error("changeDescription is required"), { statusCode: 400 });
  }
  const versionRows = await query(`select coalesce(max(version), 0) + 1 as next_version from quote_history where job_id = $1`, [jobId]);
  const version = versionRows[0].next_version;
  const rows = await query(
    `insert into quote_history (job_id, version, who, change_description)
     values ($1, $2, $3, $4)
     returning *`,
    [jobId, version, body.who || "Unknown", String(body.changeDescription).trim().slice(0, 500)]
  );
  return rows[0];
}

// -- Route handlers: public enquiry form (unauthenticated) --------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Plain short-text fields, trimmed and length-capped but otherwise
// passed through as-is (free text or a value from one of the form's own
// <select> options — either way nothing here depends on the exact set of
// allowed values, so there's no allowlist to maintain in two places).
const LEAD_TEXT_FIELDS = {
  title: 20,
  firstName: 100,
  surname: 100,
  email: 200,
  phone: 50,
  mobile: 50,
  serviceType: 100,
  movingDate: 100,
  enquirySource: 100,
  pickupAddress1: 200,
  pickupAddress2: 200,
  pickupPostcode: 20,
  pickupPropertyType: 100,
  pickupBedrooms: 20,
  pickupAccess: 100,
  pickupParking: 100,
  deliveryAddress1: 200,
  deliveryAddress2: 200,
  deliveryPostcode: 20,
  deliveryPropertyType: 100,
  deliveryAccess: 100,
  deliveryParking: 100,
  deliveryDate: 100,
  surveyType: 100,
  notes: 2000,
};

// camelCase form field name -> snake_case column name.
const LEAD_COLUMN = (field) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

function yesNoOrNull(v) {
  if (v === "yes") return true;
  if (v === "no") return false;
  return null;
}

async function createLead(body) {
  // Honeypot: a real browser never fills this in (it's visually hidden on
  // the public site's form); a bot filling every field blind will. Silent
  // "success" rather than an error, so the bot has no signal to react to.
  if (body.company) {
    return { received: true };
  }

  const firstName = (body.firstName || "").trim().slice(0, 100);
  const surname = (body.surname || "").trim().slice(0, 100);
  const email = (body.email || "").trim().slice(0, 200);
  const phone = (body.phone || "").trim().slice(0, 50);

  if (!firstName || !surname) {
    throw Object.assign(new Error("First name and surname are required"), { statusCode: 400 });
  }
  if (!email && !phone) {
    throw Object.assign(new Error("At least one of email/phone is required"), { statusCode: 400 });
  }
  if (email && !EMAIL_RE.test(email)) {
    throw Object.assign(new Error("Enter a valid email address"), { statusCode: 400 });
  }

  const columns = ["gdpr_consent", "packing_service", "packing_materials", "dismantle_reassembly", "photo_urls"];
  const values = [
    Boolean(body.gdprConsent),
    yesNoOrNull(body.packingService),
    yesNoOrNull(body.packingMaterials),
    yesNoOrNull(body.dismantleReassembly),
    Array.isArray(body.photoUrls) ? body.photoUrls.slice(0, 20).map((u) => String(u).slice(0, 500)) : [],
  ];

  for (const [field, maxLen] of Object.entries(LEAD_TEXT_FIELDS)) {
    columns.push(LEAD_COLUMN(field));
    values.push((body[field] || "").trim().slice(0, maxLen) || null);
  }

  const placeholders = columns.map((_, i) => `$${i + 1}`).join(", ");
  await query(`insert into leads (${columns.join(", ")}) values (${placeholders})`, values);
  return { received: true };
}

async function listLeads() {
  return query(`select * from leads order by created_at desc`);
}

const LEAD_UPDATABLE_COLUMNS = new Set(["status"]);
const LEAD_STATUSES = new Set(["new", "contacted", "converted", "discarded"]);

async function updateLead(leadId, body) {
  if (body.status !== undefined && !LEAD_STATUSES.has(body.status)) {
    throw Object.assign(new Error(`status must be one of ${[...LEAD_STATUSES].join(", ")}`), { statusCode: 400 });
  }
  const sets = [];
  const params = [];
  for (const col of Object.keys(body)) {
    if (!LEAD_UPDATABLE_COLUMNS.has(col)) continue;
    params.push(body[col]);
    sets.push(`${col} = $${params.length}`);
  }
  if (sets.length === 0) {
    const rows = await query(`select * from leads where id = $1`, [leadId]);
    return rows[0] || null;
  }
  params.push(leadId);
  const rows = await query(`update leads set ${sets.join(", ")} where id = $${params.length} returning *`, params);
  return rows[0] || null;
}

// Lead -> Client + Job in one transaction: either all three writes land
// (new Client, new Job, lead marked converted + linked to both) or none
// do. A client existing without its job (or vice versa) from a half-done
// conversion would be a worse state than the conversion just failing
// outright and being safe to retry.
async function convertLead(leadId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const leadRows = await client.query(`select * from leads where id = $1 for update`, [leadId]);
    const lead = leadRows.rows[0];
    if (!lead) {
      await client.query("ROLLBACK");
      return null;
    }
    if (lead.converted_client_id) {
      await client.query("ROLLBACK");
      throw Object.assign(new Error("This enquiry has already been converted"), { statusCode: 409 });
    }

    const name = [lead.first_name, lead.surname].filter(Boolean).join(" ") || lead.email || "New client";
    const pickupAddress = [lead.pickup_address1, lead.pickup_address2, lead.pickup_postcode].filter(Boolean).join(", ");
    const deliveryAddress = [lead.delivery_address1, lead.delivery_address2, lead.delivery_postcode].filter(Boolean).join(", ");

    const clientRows = await client.query(
      `insert into clients (type, name, contact_name, phone, email, billing_address)
       values ('Individual', $1, $1, $2, $3, $4)
       returning *`,
      [name, lead.phone, lead.email, pickupAddress || null]
    );
    const newClient = clientRows.rows[0];

    // job_date is a real `date` column; lead.moving_date is free text
    // ("mid-September") that won't reliably parse as one — same class of
    // bug fixed earlier for the office app's own job-creation form. Left
    // null here for staff to set a real date once they've actually spoken
    // to the customer; the requested date is preserved in notes instead.
    const jobTitle = lead.service_type
      ? `${lead.service_type}${lead.pickup_postcode ? ` — ${lead.pickup_postcode}` : ""}`
      : `Enquiry from ${name}`;
    const notes = [lead.moving_date ? `Requested move date: ${lead.moving_date}` : null, lead.notes]
      .filter(Boolean)
      .join("\n");

    const jobRows = await client.query(
      `insert into jobs (client_id, title, from_address, to_address, notes, photo_urls)
       values ($1, $2, $3, $4, $5, $6)
       returning *`,
      [newClient.id, jobTitle, pickupAddress || null, deliveryAddress || null, notes || null, lead.photo_urls || []]
    );
    const newJob = jobRows.rows[0];

    await client.query(
      `update leads set status = 'converted', converted_client_id = $1, converted_job_id = $2 where id = $3`,
      [newClient.id, newJob.id, leadId]
    );

    await client.query("COMMIT");
    return { client: newClient, job: newJob };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function addJobEvent(jobId, body) {
  const rows = await query(
    `insert into job_events (job_id, step, event_time, who, note, flag, status)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning *`,
    [
      jobId,
      body.step,
      body.time ?? body.event_time ?? null,
      body.who ?? null,
      body.note ?? null,
      Boolean(body.flag),
      body.status ?? "pending",
    ]
  );
  return rows[0];
}

// -- Route handlers: client portal ---------------------------------------
//
// The invite (client_portal_invites) is the actual access control — a
// Cognito account with no matching unclaimed invite can authenticate
// (getClaims below returns a real sub/email) but every handler here still
// refuses to serve anything until client_portal_users has a row for that
// sub, which only claimPortalInvite ever creates. See infra/db/schema.sql
// for the full reasoning.

const PORTAL_RATE_PER_CUFT = 1.35; // must mirror QuoteView's `rate` constant in src/App.jsx

function getClaims(event) {
  return event.requestContext?.authorizer?.jwt?.claims || {};
}

async function createPortalInvite(jobId) {
  const rows = await query(
    `select j.id as job_id, j.title, c.id as client_id, c.name as client_name, c.email as client_email
     from jobs j join clients c on c.id = j.client_id where j.id = $1`,
    [jobId]
  );
  if (rows.length === 0) {
    throw Object.assign(new Error("job not found"), { statusCode: 404 });
  }
  const job = rows[0];
  if (!job.client_email) {
    throw Object.assign(new Error("this client has no email on file — add one before inviting them to the portal"), { statusCode: 400 });
  }

  // Only one live invite per job at a time — a fresh "send quote" while an
  // older invite is still unclaimed retires it rather than leaving two
  // valid links floating around.
  await query(`update client_portal_invites set status = 'expired' where job_id = $1 and status = 'pending'`, [jobId]);

  const token = randomBytes(24).toString("hex");
  const inserted = await query(
    `insert into client_portal_invites (token, client_id, job_id, email, expires_at)
     values ($1, $2, $3, $4, now() + interval '14 days')
     returning token, expires_at`,
    [token, job.client_id, job.job_id, job.client_email]
  );
  return {
    token: inserted[0].token,
    expiresAt: inserted[0].expires_at,
    email: job.client_email,
    clientName: job.client_name,
    jobTitle: job.title,
  };
}

async function getPortalInvitePublic(token) {
  const rows = await query(
    `select i.status, i.expires_at, i.email, c.name as client_name, j.title as job_title
     from client_portal_invites i
     join clients c on c.id = i.client_id
     left join jobs j on j.id = i.job_id
     where i.token = $1`,
    [token]
  );
  if (rows.length === 0) return { valid: false, reason: "not_found" };
  const invite = rows[0];
  if (invite.status === "claimed") return { valid: false, reason: "already_claimed" };
  if (invite.status !== "pending" || new Date(invite.expires_at) < new Date()) return { valid: false, reason: "expired" };
  return { valid: true, email: invite.email, clientName: invite.client_name, jobTitle: invite.job_title };
}

async function getPortalClientId(sub) {
  if (!sub) return null;
  const rows = await query(`select client_id from client_portal_users where cognito_sub = $1`, [sub]);
  return rows.length ? rows[0].client_id : null;
}

async function claimPortalInvite(claims, body) {
  const sub = claims.sub;
  const email = (claims.email || "").toLowerCase();
  if (!sub || !email) {
    throw Object.assign(new Error("no verified identity on this token"), { statusCode: 401 });
  }

  const existingClientId = await getPortalClientId(sub);
  if (existingClientId) return { clientId: existingClientId, alreadyLinked: true };

  if (!body.token) {
    throw Object.assign(new Error("token is required"), { statusCode: 400 });
  }
  const invites = await query(
    `select id, client_id, email, status, expires_at from client_portal_invites where token = $1`,
    [body.token]
  );
  if (invites.length === 0) {
    throw Object.assign(new Error("invite not found"), { statusCode: 404 });
  }
  const invite = invites[0];
  if (invite.status !== "pending" || new Date(invite.expires_at) < new Date()) {
    throw Object.assign(new Error("this invite has expired or already been used"), { statusCode: 410 });
  }
  if (invite.email.toLowerCase() !== email) {
    throw Object.assign(new Error("this invite was sent to a different email address"), { statusCode: 403 });
  }

  await query(`update client_portal_invites set status = 'claimed', claimed_at = now() where id = $1`, [invite.id]);
  await query(
    `insert into client_portal_users (cognito_sub, client_id, email) values ($1, $2, $3)
     on conflict (cognito_sub) do nothing`,
    [sub, invite.client_id, email]
  );
  return { clientId: invite.client_id, alreadyLinked: false };
}

async function getPortalMe(claims) {
  const clientId = await getPortalClientId(claims.sub);
  if (!clientId) {
    throw Object.assign(new Error("no client account linked to this login"), { statusCode: 403 });
  }
  const clients = await query(`select id, name, contact_name, email, phone from clients where id = $1`, [clientId]);
  // A job the office hasn't sent a quote for yet (quote_status still
  // 'draft') isn't something the client should see at all — not just a UI
  // choice, this is the API not returning it.
  const jobs = await query(
    `select id, title, stage, quote_status, quote_total, job_date, from_address, to_address
     from jobs where client_id = $1 and quote_status != 'draft' order by created_at desc`,
    [clientId]
  );
  return { client: clients[0], jobs };
}

async function getPortalJob(claims, jobId) {
  const clientId = await getPortalClientId(claims.sub);
  if (!clientId) {
    throw Object.assign(new Error("no client account linked to this login"), { statusCode: 403 });
  }
  const jobs = await query(
    `select id, client_id, title, from_address, to_address, job_date, time_window, stage,
            cubic_ft, quote_total, quote_version, quote_status
     from jobs where id = $1`,
    [jobId]
  );
  if (jobs.length === 0 || jobs[0].client_id !== clientId || jobs[0].quote_status === "draft") {
    throw Object.assign(new Error("not found"), { statusCode: 404 });
  }
  const inventory = await query(
    `select id, room, item_name, qty, cubic_ft, packing_category from job_inventory_items where job_id = $1 order by room`,
    [jobId]
  );
  return { ...jobs[0], inventory };
}

async function removePortalInventoryItem(claims, jobId, itemId) {
  const clientId = await getPortalClientId(claims.sub);
  if (!clientId) {
    throw Object.assign(new Error("no client account linked to this login"), { statusCode: 403 });
  }
  const jobs = await query(`select * from jobs where id = $1`, [jobId]);
  if (jobs.length === 0 || jobs[0].client_id !== clientId) {
    throw Object.assign(new Error("not found"), { statusCode: 404 });
  }
  const job = jobs[0];
  if (job.quote_status === "accepted") {
    throw Object.assign(new Error("this quote is already accepted and can no longer be changed here — contact the office to amend it"), { statusCode: 409 });
  }

  const items = await query(`select * from job_inventory_items where id = $1 and job_id = $2`, [itemId, jobId]);
  if (items.length === 0) {
    throw Object.assign(new Error("item not found"), { statusCode: 404 });
  }
  const item = items[0];

  const currentCuft = Number(job.cubic_ft) || 0;
  const currentTotal = Number(job.quote_total) || 0;
  // Everything about the current total that isn't explained by volume ×
  // rate is treated as a fixed surcharge (stairs, ULEZ, packing — see
  // QuoteView's modifiers, which aren't individually stored) and carried
  // forward unchanged: removing a sofa doesn't remove the stairs surcharge.
  const surcharge = Math.max(0, currentTotal - currentCuft * PORTAL_RATE_PER_CUFT);
  const removedCuft = Number(item.cubic_ft) * Number(item.qty);
  const newCuft = Math.max(0, currentCuft - removedCuft);
  const newTotal = Math.round((newCuft * PORTAL_RATE_PER_CUFT + surcharge) * 100) / 100;

  await query(`delete from job_inventory_items where id = $1`, [itemId]);
  await query(
    `update jobs set cubic_ft = $1, quote_total = $2, quote_version = quote_version + 1, updated_at = now() where id = $3`,
    [newCuft, newTotal, jobId]
  );
  await query(
    `insert into quote_history (job_id, version, who, change_description)
     values ($1, (select coalesce(max(version), 0) + 1 from quote_history where job_id = $1), $2, $3)`,
    [jobId, claims.email || "Client", `Client removed "${item.item_name}" via the portal — quote reduced to £${newTotal.toFixed(2)}`]
  );

  return getPortalJob(claims, jobId);
}

async function acceptPortalQuote(claims, jobId) {
  const clientId = await getPortalClientId(claims.sub);
  if (!clientId) {
    throw Object.assign(new Error("no client account linked to this login"), { statusCode: 403 });
  }
  const jobs = await query(`select * from jobs where id = $1`, [jobId]);
  if (jobs.length === 0 || jobs[0].client_id !== clientId) {
    throw Object.assign(new Error("not found"), { statusCode: 404 });
  }
  const job = jobs[0];
  if (job.quote_status === "accepted") {
    return getPortalJob(claims, jobId);
  }
  if (job.quote_status !== "sent") {
    throw Object.assign(new Error("this quote hasn't been sent yet"), { statusCode: 409 });
  }

  await query(`update jobs set quote_status = 'accepted', stage = greatest(stage, 3), updated_at = now() where id = $1`, [jobId]);
  await query(
    `insert into quote_history (job_id, version, who, change_description)
     values ($1, (select coalesce(max(version), 0) + 1 from quote_history where job_id = $1), $2, $3)`,
    [jobId, claims.email || "Client", "Client accepted the quote via the client portal — job moved to Scheduled"]
  );
  return getPortalJob(claims, jobId);
}

// -- Router -----------------------------------------------------------

export const handler = async (event) => {
  // Direct `aws lambda invoke` for one-off schema migration (see
  // infra/terraform/README.md) — not reachable via API Gateway, since it
  // isn't wired to any route.
  if (event?.migrate === true) {
    const sql = readFileSync(join(__dirname, "schema.sql"), "utf8");
    await pool.query(sql);
    return { migrated: true };
  }


  const routeKey = event.routeKey ?? `${event.requestContext?.http?.method ?? "GET"} ${event.rawPath ?? "/"}`;
  const params = event.pathParameters ?? {};

  try {
    switch (routeKey) {
      case "GET /health":
        return json(200, { ok: true });

      case "GET /clients":
        return json(200, await listClients());

      case "POST /clients":
        return json(201, await createClient(parseBody(event)));

      case "GET /clients/{clientId}": {
        const client = await getClient(params.clientId);
        return client ? json(200, client) : json(404, { error: "not found" });
      }

      case "DELETE /clients/{clientId}": {
        const ok = await deleteClient(params.clientId);
        return ok ? json(204, null) : json(404, { error: "not found" });
      }

      case "GET /clients/{clientId}/interactions":
        return json(200, await listInteractions(params.clientId));

      case "POST /clients/{clientId}/interactions":
        return json(201, await addInteraction(params.clientId, parseBody(event)));

      case "POST /clients/{clientId}/jobs":
        return json(201, await createJob(params.clientId, parseBody(event)));

      case "GET /jobs/{jobId}": {
        const job = await getJob(params.jobId);
        return job ? json(200, job) : json(404, { error: "not found" });
      }

      case "PATCH /jobs/{jobId}":
        return json(200, await updateJob(params.jobId, parseBody(event)));

      case "POST /jobs/{jobId}/events":
        return json(201, await addJobEvent(params.jobId, parseBody(event)));

      case "POST /jobs/{jobId}/inventory":
        return json(201, await addInventoryItem(params.jobId, parseBody(event)));

      case "PATCH /jobs/{jobId}/inventory/{itemId}": {
        const updated = await updateInventoryItem(params.jobId, params.itemId, parseBody(event));
        return updated ? json(200, updated) : json(404, { error: "not found" });
      }

      case "DELETE /jobs/{jobId}/inventory/{itemId}":
        await deleteInventoryItem(params.jobId, params.itemId);
        return json(204, null);

      case "POST /jobs/{jobId}/quote-history":
        return json(201, await addQuoteHistory(params.jobId, parseBody(event)));

      case "POST /jobs/{jobId}/photos":
        return json(201, await addJobPhotos(params.jobId, parseBody(event)));

      case "POST /public/enquiries":
        return json(201, await createLead(parseBody(event)));

      case "GET /leads":
        return json(200, await listLeads());

      case "PATCH /leads/{leadId}": {
        const lead = await updateLead(params.leadId, parseBody(event));
        return lead ? json(200, lead) : json(404, { error: "not found" });
      }

      case "DELETE /leads/{leadId}":
        await deleteLead(params.leadId);
        return json(204, null);

      case "POST /leads/{leadId}/convert": {
        const result = await convertLead(params.leadId);
        return result ? json(201, result) : json(404, { error: "not found" });
      }

      case "POST /jobs/{jobId}/portal-invite":
        return json(201, await createPortalInvite(params.jobId));

      case "GET /public/portal/invite/{token}":
        return json(200, await getPortalInvitePublic(params.token));

      case "POST /portal/claim":
        return json(200, await claimPortalInvite(getClaims(event), parseBody(event)));

      case "GET /portal/me":
        return json(200, await getPortalMe(getClaims(event)));

      case "GET /portal/jobs/{jobId}":
        return json(200, await getPortalJob(getClaims(event), params.jobId));

      case "DELETE /portal/jobs/{jobId}/inventory/{itemId}":
        return json(200, await removePortalInventoryItem(getClaims(event), params.jobId, params.itemId));

      case "POST /portal/jobs/{jobId}/accept":
        return json(200, await acceptPortalQuote(getClaims(event), params.jobId));

      // Called by the inbound-email Lambda (infra/lambda/inbound-email), not
      // a browser — there's no Cognito token to check here, so a shared
      // secret takes its place. This route has no authorizer in API
      // Gateway at all (see api_gateway.tf), so the check has to happen
      // here or not at all.
      case "POST /internal/inbound-email": {
        const provided = event.headers?.["x-internal-secret"];
        if (!INTERNAL_EMAIL_SECRET || provided !== INTERNAL_EMAIL_SECRET) {
          return json(401, { error: "unauthorized" });
        }
        const body = parseBody(event);
        if (!body.clientId) {
          return json(400, { error: "clientId is required" });
        }
        return json(201, await addInteraction(body.clientId, {
          type: "email",
          direction: "inbound",
          subject: body.subject,
          notes: body.text,
          createdBy: body.fromAddress || "Client (auto-captured)",
          occurredAt: body.receivedAt,
          messageId: body.messageId,
          inReplyTo: body.inReplyTo,
        }));
      }

      default:
        return json(404, { error: "no such route", routeKey });
    }
  } catch (err) {
    console.error(err);
    return json(err.statusCode || 500, { error: err.message || "internal error" });
  }
};
