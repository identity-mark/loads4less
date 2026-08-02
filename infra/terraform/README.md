# Loads4Less office app — Phase 1 infrastructure

Terraform for the first slice of the [architecture doc](../../loads4less-moveman-replacement-architecture.md)'s
Phase 1: the office web app talking to a real Client/Job data store instead
of in-memory mock data, per Section 10's roadmap.

## What this builds

| Piece | Resource | Notes |
|---|---|---|
| Office frontend hosting | S3 (private) + CloudFront (OAC) | HTTPS via default `*.cloudfront.net` cert, no custom domain yet |
| Public site hosting | Separate S3 (private) + CloudFront (OAC) | `public_site.tf` — plain static site, no build step |
| Auth | 3 separate Cognito user pools: Office, Crew, CIAM | See "Auth model" below |
| API | API Gateway HTTP API + 2 Lambdas | Per-pool JWT authorizer; one route (`POST /public/enquiries`) is deliberately open |
| Database | Standard RDS PostgreSQL (`db.t4g.micro`) | Not Aurora — see "Why not Aurora" below |

## Public marketing site

`public-site/` (repo root) is a separate, plain HTML/CSS/JS site — no
React, no build step — deployed to its own S3+CloudFront pair
(`public_site.tf`), independent from the office console. Its "Get a
quote" form posts to `POST /public/enquiries`, the one route on this API
with no Cognito authorizer at all (anyone on the internet can call it,
by design — there's no user to authenticate for an anonymous enquiry).

That route writes to a `leads` table (`infra/db/schema.sql`), **not**
`clients` — a public unauthenticated route should never share a table
with the data office staff trust for real client records. Converting a
lead into an actual Client is a manual step for office staff (matches
the architecture doc's Section 8 "human-in-the-loop" requirement) — no
route does that automatically yet.

Abuse protections on that one route: a honeypot field
(`infra/lambda/data-api/index.mjs`'s `createLead` — silently accepts but
discards submissions with the hidden `company` field filled in) plus a
tight API Gateway throttle (`aws_apigatewayv2_stage.default`'s
`route_settings` — 2 req/s, burst 5) layered on top.

Deploy it the same way as the office frontend, just against the other
bucket/distribution:
```bash
aws s3 sync public-site/ "s3://$(terraform output -raw public_site_bucket_name)" --delete
aws cloudfront create-invalidation \
  --distribution-id "$(terraform output -raw public_site_distribution_id)" --paths '/*'
```

**Two Lambdas, not one**, because of the DB choice: `data-api` (Clients/Jobs,
VPC-attached to reach RDS directly) and `users-api` (Office user
management via Cognito, outside the VPC, unchanged networking). See
`lambda_data.tf` / `lambda_users.tf`.

## Why not Aurora

This started as Aurora Serverless v2 + the RDS Data API (see git history /
the PRODUCTION TODO in `database.tf` for the full reasoning that drove that
original choice — cheap scale-to-zero, no VPC needed for Lambda). The first
real deploy hit a wall this account's Terraform-driven automation can't
currently get around:

This AWS account is on a **`FREE` account plan** — a newer, separate
safeguard from classic Free Tier (check with
`aws freetier get-account-plan-state`). It rejects `CreateDBCluster`
(Aurora) entirely unless the request uses AWS's `--with-express-configuration`
mode, which the Terraform AWS provider doesn't expose yet. Standard RDS
instances aren't subject to this restriction and are the classic Free Tier
path (750 hrs/month `db.t4g.micro`, 20GB storage, 12 months from account
creation) — so that's what's deployed instead.

The real cost of that swap: standard RDS has no Data API, so `data-api`
needs a genuine TCP connection, which means it has to run inside the VPC.
To keep that at zero added monthly cost (no NAT Gateway, no VPC interface
endpoints), its DB password is injected as a plain environment variable at
deploy time instead of fetched from Secrets Manager at runtime, and it
talks to nothing except RDS. Full list of what to revisit before this is a
production database — including switching back to Aurora — is the
PRODUCTION TODO block at the bottom of `database.tf`.

## Auth model

Three Cognito user pools (`cognito.tf`), one per trust boundary, each with
its own app client and its own API Gateway JWT authorizer — a token from
one pool is never valid against another pool's authorizer:

- **Office** (`office`) — admin-created accounts only. Three groups:
  `admin` > `supervisor` > `standard` (precedence order). Group membership
  shows up as a `cognito:groups` claim in the token; the API Lambda can
  read it to gate specific actions once those rules are defined — nothing
  is gated by role yet beyond "is this a valid Office user at all".
- **Crew** (`crew`) — admin-created accounts, one group: `removal_crew`.
  Longer-lived tokens (12h) than Office, since field crew are on poor
  signal for a whole shift. Provisioned for the Phase 2 crew app; no API
  routes use its authorizer yet.
- **CIAM** (`ciam`) — the client self-service portal pool. Self-signup
  enabled (the other two are admin-created only), no groups — a client is
  just a client. Provisioned for the Phase 3 client portal; no API routes
  use its authorizer yet.

All three share the account-wide 50,000 MAU Cognito free tier (it's not
per-pool) — worth watching once client volume is real.

## Cost posture

This was built to a "secure, but minimum cost" brief. The choices that
matter most for the bill:

- **No NAT Gateway, despite `data-api` being VPC-attached.** It only ever
  talks to RDS, which is in the same VPC — no internet access needed, so
  no NAT Gateway (otherwise the single biggest fixed cost in a stack like
  this, ~$32/month+). CloudWatch Logs delivery still works from a
  VPC-attached Lambda with no NAT — that goes over the Lambda service's
  own channel, not the function's VPC networking.
- **`db.t4g.micro`, single-AZ, 20GB** — sized to the account's Free Tier
  ceiling, not to real load. See `database.tf`'s PRODUCTION TODO before
  this holds anything you can't afford to lose (no Multi-AZ yet).
- **API Gateway HTTP API, not REST API** — about 70% cheaper per request.
- **CloudFront `PriceClass_100`** — North America + Europe edge locations
  only, which is all a UK office team needs.
- **No custom domain / ACM cert yet** — the default CloudFront domain is
  free HTTPS with zero setup. Add a domain later without restructuring
  anything here (see `versions.tf`'s `us_east_1` provider, already in place
  for when a cert is needed).
- **No WAF yet.** WAF has a flat monthly cost even at zero traffic. Worth
  adding before this is reachable by anyone outside the office — noted as
  a deliberate gap, not an oversight.
- **Short log retention** (14 days on Lambda logs, 1-day DB backups) to
  cap CloudWatch/backup storage growth — 1 day also happens to be this
  account's Free Tier ceiling (an earlier attempt at 3 days on Aurora was
  rejected with `FreeTierRestrictionError`; see "Why not Aurora" above).

## Security posture

- S3 has zero public access; only CloudFront (via Origin Access Control)
  can read it.
- The static bundle itself isn't the secret — it's just HTML/JS/CSS.
  Actual client/job data is protected at the API: every data route
  requires a valid Cognito-issued JWT, checked by API Gateway's authorizer
  before the Lambda ever runs.
- The RDS instance's security group allows inbound Postgres **only from
  the `data-api` Lambda's own security group** — nothing else in the VPC,
  and nothing outside it (`publicly_accessible = false`).
- DB credentials are AWS-managed (`manage_master_user_password = true`),
  generated into Secrets Manager. Terraform reads the value once at apply
  time to inject it into `data-api`'s environment (see `database.tf`
  PRODUCTION TODO #3 for the runtime-fetch alternative and why it wasn't
  used) — the Lambda's own IAM role has no Secrets Manager permission at
  all, since it never calls Secrets Manager itself.
- `data-api` and `users-api` have **separate IAM roles**, each scoped to
  only what that function does (RDS network access vs. Cognito admin
  actions on exactly the Office pool) — no wildcard resource ARNs, no
  shared over-broad role.

## First-time setup

State lives in S3 (`versions.tf`'s `backend "s3"` block), in a bucket
created once by the separate [`infra/terraform-bootstrap`](../terraform-bootstrap)
root module — that module has to exist and be applied first, since this
config can't create the very bucket its own state lives in. It's already
been applied for this project (bucket `loads4less-terraform-state-<account
id>`); re-run it only if setting this up in a different AWS account.
Locking is via Terraform's native S3 lock file (Terraform >= 1.10) — no
DynamoDB table to manage.

`data-api`'s zip has to include `node_modules` (it depends on `pg`, which
isn't part of the AWS SDK the Lambda runtime ships for free) — run
`npm install --omit=dev` in `infra/lambda/data-api` before `terraform apply`
if that directory doesn't already have a `node_modules` folder.

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars   # edit if needed
terraform init
terraform apply
```

### Load the schema

The database starts empty. There's no direct network path to run `psql`
from a laptop against it (private VPC, no public accessibility, by
design) — instead, invoke the `data-api` Lambda directly (bypassing API
Gateway entirely) with a special payload it recognizes as a one-off
migration request rather than a normal API call:

```bash
aws lambda invoke \
  --function-name "$(terraform output -raw data_api_lambda_name)" \
  --payload '{"migrate": true}' \
  --cli-binary-format raw-in-base64-out \
  /tmp/migrate-out.json
cat /tmp/migrate-out.json   # expect {"migrated": true}
```

`infra/lambda/data-api/schema.sql` (a copy of `infra/db/schema.sql`,
bundled into the Lambda's zip so it's actually available at runtime) gets
run as one multi-statement query — `pg` (unlike the old RDS Data API)
handles that natively, no statement-splitting needed.

### Create an Office user and assign a role

```bash
POOL_ID=$(terraform output -raw office_user_pool_id)

aws cognito-idp admin-create-user \
  --user-pool-id "$POOL_ID" \
  --username someone@loads4less.co.uk \
  --user-attributes Name=email,Value=someone@loads4less.co.uk Name=email_verified,Value=true

# role is one of: admin | supervisor | standard
aws cognito-idp admin-add-user-to-group \
  --user-pool-id "$POOL_ID" \
  --username someone@loads4less.co.uk \
  --group-name standard
```

This CLI path is only needed to **bootstrap the first Admin** — every
Admin user after that can create/manage other Office users (including
setting their role, disabling, or removing them) from the app itself, in
Admin > Users (`AdminUsersView` in `src/App.jsx`, backed by `users-api`'s
`/users` routes). Anyone not in the `admin` group gets a 403 from those
routes regardless of what the UI shows — enforced in `users-api`, not
just hidden in the sidebar.

### Create a Crew user (same pattern, crew pool)

```bash
POOL_ID=$(terraform output -raw crew_user_pool_id)

aws cognito-idp admin-create-user \
  --user-pool-id "$POOL_ID" \
  --username crew.member@loads4less.co.uk \
  --user-attributes Name=email,Value=crew.member@loads4less.co.uk Name=email_verified,Value=true

aws cognito-idp admin-add-user-to-group \
  --user-pool-id "$POOL_ID" \
  --username crew.member@loads4less.co.uk \
  --group-name removal_crew
```

Client (CIAM) accounts aren't created this way — that pool has self-signup
enabled for the client portal itself (Phase 3) to use once it exists.

### Point the frontend at this stack

Copy `.env.example` (repo root) to `.env.local` and fill in the three
`terraform output` values:

```bash
cd ../..                 # repo root
cp .env.example .env.local
# edit .env.local: VITE_API_BASE_URL, VITE_COGNITO_USER_POOL_ID, VITE_COGNITO_CLIENT_ID
# — the office app uses the Office pool specifically:
#   terraform output -raw office_user_pool_id
#   terraform output -raw office_app_client_id
```

Then also update `cors_allowed_origins` in `terraform.tfvars` to include the
real CloudFront domain once you have it, and re-apply.

### Deploy the frontend

```bash
npm install && npm run build
aws s3 sync dist/ "s3://$(cd infra/terraform && terraform output -raw frontend_bucket_name)" --delete
aws cloudfront create-invalidation \
  --distribution-id "$(cd infra/terraform && terraform output -raw cloudfront_distribution_id)" \
  --paths '/*'
```

## What's deliberately not here yet

- `src/App.jsx` now signs in via Cognito (`src/auth.js`) and fetches/creates
  Clients and Jobs through the real API (`src/api.js`) instead of the old
  in-memory mock data — but Survey, Quote, Schedule, Tracker and Invoice
  screens are still UI-only (matching what was already just a mockup for
  those before); wiring those up is follow-on work once those API routes
  exist.
- Survey/Quote/Invoice as fully separate services — Phase 1 keeps one
  Lambda and a schema close to the current mockup's flat shape
  (`infra/db/schema.sql`); splitting into the architecture doc's
  Client/Job/Quote/Invoice services and normalized Contacts/Addresses is a
  later-phase refactor once there's a real need for it.
- WAF, custom domain, multi-AZ/always-warm DB, VPC hardening beyond what's
  here — all called out above as intentional Phase 1 gaps, not gaps
  someone forgot.
