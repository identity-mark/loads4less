# Loads4Less — Cloud-Native Moveman Replacement
### Product & Architecture Design Document (v0.1 — Discovery Draft)

---

## 1. Context & Recommendation

Moveman (Enhanced Operating Systems Ltd) is the incumbent UK removals management platform, covering enquiry → survey → quote → job → storage → invoicing, with a surveyor mobile app (MoveMan Mobile), a crew job app (MoveMan Job), Sage/Xero/QuickBooks accounting integration, and Blink Payment integration for card/link payments. It does not appear to publish a public partner API — this needs direct confirmation from Enhanced Operating Systems before assuming any integration path is available. Treat "integrate with Moveman" as unverified until confirmed.

**Recommendation:** Build a purpose-built, AWS-native platform rather than buy a generic CRM SaaS. Reasoning:
- Your lifecycle (Client → Survey → Quote → Job → Invoice → Move Closed) with **cubic-foot quoting**, **crew-stage workflows**, and **PII/BI segregation** is domain-specific enough that a generic CRM (HubSpot, Salesforce, Zoho) would need heavy customization to match Moveman's depth, and you'd still be paying per-seat SaaS fees while building most of this anyway.
- A generic CRM is worth reconsidering only for the **inbound enquiry/lead capture and email-automation layer** (see Section 8) — that part is a commodity problem and tools like HubSpot Service Hub or Zoho Desk are mature there. Recommend a **hybrid**: bespoke core (Client/Job/Quote/Invoice engine) + evaluate a commodity CRM connector purely for enquiry triage, OR build a lightweight enquiry-agent using AWS Bedrock (see Section 8) so you own the full data model from day one — important given your PII/BI segregation goal.
- Building natively also directly serves your stated goal of **reselling as a multi-tenant SaaS** — a wrapped third-party CRM makes that commercially and technically awkward (licensing, white-labelling, per-tenant data isolation).

This is a genuinely large program (12–18 months to full parity + resale-readiness). Section 10 proposes a phased, API-first rollout so you get relief for the office team quickly rather than waiting for the full build.

---

## 2. Core Domain Model

Key modelling decision up front: **Client ≠ Job**. A client (e.g. a council) is one CRM record with many Jobs, each with its own lifecycle, survey, quote, crew, and invoice.

```
Client (org or individual)
 ├── Contacts (1..n people, roles: booker / site contact / payer)
 ├── Addresses (billing, and per-job pickup/delivery)
 └── Jobs (1..n)
      ├── Survey
      │    ├── Inventory items (room, item, qty, cubic ft, notes, photos)
      │    ├── Access notes (parking, stairs, lift, ULEZ, permits)
      │    └── Surveyor, date, method (in-person / video / self-survey)
      ├── Quote
      │    ├── Version history (immutable snapshots + diff)
      │    ├── Cubic ft total → rate card → price breakdown
      │    ├── Additional services (packing materials, storage, insurance)
      │    └── Status: draft / sent / accepted / expired / revised
      ├── Job Execution
      │    ├── Crew assignment (team + vehicle)
      │    ├── Scheduled date/time window
      │    ├── Stage log (see Section 4 — timestamped, geo-tagged, actor-tagged)
      │    ├── Exception notes (discrepancies vs quote)
      │    ├── Payment record
      │    └── Tracking events (for client-facing tracking)
      └── Invoice
           ├── Generated from accepted quote + job exceptions/variations
           ├── Payment status, linked to Sage/Xero/QuickBooks
           └── Move Closed → triggers archival/BI ETL

Audit Log (cross-cutting)
 └── Every mutation to Client/Survey/Quote/Job/Invoice: who, when, what changed, before/after
```

**History requirement**: implement Quote and Job as **event-sourced or snapshot-versioned** records — every edit creates a new version row (not an in-place update), linked to `user_id`, `timestamp`, `channel` (staff/portal/crew app), and `reason`. This satisfies "keep history stored against the quote/job, and by whom" and also gives you a clean audit trail for disputes (e.g. "client said quote didn't include the piano").

---

## 3. PII / Operational / BI Data Segregation

This is a foundational architecture decision, not an afterthought — do it from day one; retrofitting is expensive.

**Pattern: separate PII store from operational/BI store, joined only by opaque IDs.**

- **PII store** (Aurora PostgreSQL, encrypted, restricted IAM access, field-level encryption for sensitive fields): names, phone numbers, emails, exact addresses, payment tokens (never raw card data — use Blink/Stripe tokenization).
- **Operational/BI store** (separate schema or separate DB, e.g. Redshift Serverless or Aurora + materialized views feeding QuickSight): job attributes with PII replaced by surrogate keys — cubic footage, distance bands (not exact addresses — use postcode district or geohash-truncated coordinates), move date, crew size, duration per stage, quote-to-invoice variance, lead source, cancellation reason.
- A **tokenization/anonymization service** sits between the two — this is what lets your BI and quoting-model teams query freely without ever touching PII, and lets you apply UK GDPR data minimization and right-to-erasure cleanly (delete/anonymize in the PII store; the BI store already has no PII to erase).
- This also directly improves your **quoting model**: with anonymized historical job data (cubic ft, distance band, floor/stairs, access constraints, actual crew time vs quoted time) in a clean BI store, you can build a regression/ML model to refine cubic-ft rate cards over time (Section 6) without any PII/GDPR risk in the training data.

---

## 4. Crew Mobile App (Field)

**Platform**: React Native (iOS/Android) or Flutter — single codebase, offline-capable (crew are often in poor-signal areas: basements, rural pickups). Local SQLite/WatermelonDB cache, sync on reconnect.

**Access control**: crew see only jobs assigned to them for the day — a simple "My Jobs Today" list, no visibility into other crews' jobs, quotes, or client financials beyond what's needed on site.

**Job lifecycle stages (linear, self-intuitive stepper UI — one big "Next Stage" action per screen, no menus to hunt through):**

| # | Stage | Captures |
|---|-------|----------|
| 1 | Review job | Read-only view: inventory, access notes, special items, quote summary |
| 2 | Check out stock/packing materials | Scan/select materials issued from depot (barcode or manual count) |
| 3 | Leave depot | Auto GPS + timestamp, one-tap confirm |
| 4 | Arrive at pickup address | Auto GPS + timestamp |
| 5 | Leave pickup address | Timestamp + **discrepancy capture**: free text + photo, structured tags (e.g. "extra items", "access issue", "damage noted") — feeds back to office for quote reconciliation |
| 6 | Take payment | Card-present via Blink/Stripe Terminal SDK, or payment link sent, or "cash — office to confirm"; balance vs deposit already paid shown automatically |
| 7 | Arrive at delivery address | Auto GPS + timestamp |
| 8 | Leave delivery address | Timestamp + notes/photos (condition, client sign-off, e-signature capture) |
| 9 | Job complete | Summary shown, syncs to office; triggers invoice-ready state |

A persistent **progress bar** at the top of the crew app shows the current stage out of 9 — this same stage indicator is what powers the client-facing tracking (Section 6) and the office dashboard (Section 5).

Each stage transition is an **immutable event** written to the Job's stage log (actor = specific crew member, device, GPS, timestamp) — this is both your audit trail and your live tracking feed.

---

## 5. Office Staff Web App

**Platform**: React + TypeScript SPA, served via CloudFront/S3, calling API Gateway.

**Design goal — "little training needed":**
- Single "Client 360" view: search/select a client (individual or org like a council), see all their Jobs as cards showing current lifecycle stage (Survey / Quote / Job Scheduled / In Progress / Invoiced / Closed) with a colour-coded stage badge — critical since one client can have many concurrent jobs.
- One primary action per screen (create client → add job → book survey → build quote → schedule crew → generate invoice), wizard-style, mirroring the crew app's stepper pattern so the mental model is consistent across office and field.
- Quote builder: room-by-room / item-by-item inventory entry (reuse survey data if a survey was done), auto-calculates total cubic ft, applies rate card + distance + access surcharges, shows live price as items are added.
- Drag-and-drop scheduling calendar (parity with Moveman's diary feature, per crew/vehicle).
- Live job monitoring: office sees the same stage progress the crew app is updating, in real time (via WebSocket/AppSync subscription), so they can proactively call a client if a job is running late.
- Every screen shows "last edited by / when" and a version history drawer for quotes.

---

## 6. Client Self-Service Portal

**Platform**: same web app shell, client-scoped auth (Cognito), or a lighter public site for anonymous ballpark quotes.

Two entry points:
1. **Anonymous ballpark quote widget** (embeddable on the marketing site): postcode-to-postcode + rough inventory (room-count or a simple item picker) → instant indicative cubic-ft-based price range, no login required. Captures the lead into the CRM as a new prospective Client + draft Quote, feeding the automated-response engine (Section 8).
2. **Logged-in client portal**: existing clients can view their quote/job, request changes (which creates a new quote version + notifies office for approval — client edits shouldn't silently overwrite an accepted quote), upload additional inventory/photos, see the same 9-stage job tracker crew is updating (client-safe subset — no internal notes/pricing detail, just "crew has left your pickup address" style milestones), and download invoices.

---

## 7. Cubic-Foot Quoting Model

- Rate card: £/cubic ft banded by distance, with modifiers (stairs/no lift, long carry, ULEZ/congestion zone, packing materials, storage, insurance tier, weekend/peak surcharge).
- Survey and portal inventory both feed a shared **Inventory Item catalogue** (sofa = X cu ft, etc.) so cubic footage is calculated consistently whether captured by a surveyor, crew, or client self-entry.
- Quote = base cubic-ft rate × total volume + modifiers, itemized and shown to the client, versioned on every change.
- Feed actual-vs-quoted variance (captured at crew stage 5/8) back into the BI store to refine the rate card over time — this is the accurate-quoting improvement you mentioned, and it only works cleanly if it's pulling from the anonymized BI store, not the live operational PII store.

---

## 8. Automating Enquiry Handling (the "tactical fix")

Since this is the most immediate pain (office overrun), it can be delivered **before** the full platform, as a thin layer:

- **Inbound**: emails/web-form enquiries land in a shared inbox → ingested via SES or a connector (Gmail API is already available to you as a connector) → classified (new enquiry / existing client query / complaint / payment query) using Bedrock (Claude) with your email templates as grounding.
- **Suggested response, human-in-the-loop**: the model drafts a reply from your approved template library + the specific enquiry details; it lands in a queue for a staff member to approve/edit/send — not auto-sent, per your requirement. This alone typically removes 60–80% of first-draft-writing time without any risk of a wrong quote going out unsupervised.
- **Ballpark quotes**: routine "how much to move a 3-bed house from X to Y" enquiries can be answered automatically with the anonymous quote widget logic from Section 6, either auto-sent (low risk, clearly labelled "indicative only") or routed through the same approval queue depending on your risk appetite.
- This can run as a bolt-on against your **current** Moveman data (exported/CSV or manual entry) while the full platform is built, satisfying "tactical fix to free up resources" without waiting 12+ months.

---

## 9. AWS Cloud-Native Architecture (Reference)

```
Client apps: React SPA (office/portal) · React Native (crew)
        │
   CloudFront + S3 (static hosting)
        │
   API Gateway (REST + WebSocket) ── Cognito (auth: staff / crew / client pools, separate)
        │
   ┌────┴─────────────────────────────────────────┐
   │  Application layer — ECS Fargate or Lambda     │
   │  (Client/Job/Quote/Invoice services, event-    │
   │   sourced via EventBridge for stage transitions)│
   └────┬─────────────────────────────────────────┘
        │
   Aurora PostgreSQL (PII + operational, Multi-AZ) ── field-level KMS encryption
        │
   EventBridge → Anonymization/tokenization Lambda → Redshift Serverless / Aurora BI schema
        │                                                   │
   S3 (photos, signatures, documents) + Rekognition (optional: damage photo tagging)   QuickSight (BI dashboards)
        │
   SES (email) + Bedrock (Claude, enquiry classification/drafting) + SNS/Pinpoint (SMS tracking notifications)
        │
   Step Functions (invoice generation, quote-expiry reminders, scheduled BI ETL)
        │
   Location Service (crew GPS/tracking) + AppSync (real-time stage subscriptions to office dashboard & client portal)
        │
   Integrations: Sage/Xero/QuickBooks (accounting), Blink/Stripe (payments), Google Workspace (email, already connected)
```

**Multi-tenancy for resale**: design tenant isolation from day one — either separate Aurora schemas per tenant (simpler, good to ~hundreds of tenants) or row-level `tenant_id` with Postgres RLS (cheaper at scale). Cognito user pools scoped per tenant or per-tenant app client. Rate cards, email templates, and branding are all tenant-configurable data, not code — this is what turns "Loads4Less's system" into "a SaaS product."

---

## 10. Phased Roadmap

| Phase | Scope | Outcome |
|---|---|---|
| 0 (4–6 wks) | Enquiry automation bolt-on (Section 8) against current Moveman data | Immediate office relief |
| 1 (8–12 wks) | Core data model + office web app: Client → Survey → Quote (cubic ft) → Job → Invoice, PII/BI split from the start | Office can run new jobs end-to-end without Moveman |
| 2 (6–8 wks) | Crew mobile app, 9-stage lifecycle, offline sync, payment capture | Field parity, live tracking data starts flowing |
| 3 (4–6 wks) | Client portal: ballpark quotes, self-service, tracking view | Reduces inbound quote-status calls |
| 4 (ongoing) | BI/quoting model refinement, accounting integrations, multi-tenant hardening for resale | SaaS-ready |

Run Moveman and the new system **in parallel** through Phase 2–3 (dual-entry or one-way sync) rather than a hard cutover — removals is an operationally unforgiving domain to have downtime in.

---

## Open Questions to Resolve Next

1. Confirm with Enhanced Operating Systems whether Moveman has any public/partner API or bulk export — this determines whether Phase 0/1 can pull historical data programmatically or needs manual export.
2. Current volume: jobs/month, concurrent crews/vehicles, peak season multiplier — sizes the AWS spend and Aurora tier.
3. Accounting system currently in use (Sage/Xero/QuickBooks) and payment provider (Blink/other) — confirms integration targets.
4. Appetite for auto-sending ballpark quotes vs. always requiring approval.
5. Regulatory/insurance requirements specific to removals (BAR membership standards, goods-in-transit insurance data capture) that must be modelled.
