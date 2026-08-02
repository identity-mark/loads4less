# Deploying this mockup to AWS

> **Update:** Phase 1 infrastructure (S3 + CloudFront, 3 Cognito pools,
> API Gateway, RDS Postgres) now exists as Terraform in [`infra/terraform`](infra/terraform/README.md),
> deployed and live. It also includes Office user management (Admin > Users
> in the app). Everything below describes the original no-backend mockup
> deploy and is superseded by that for anything beyond a quick throwaway
> preview.

This is a static single-page app (Vite + React) — no server/backend needed to view it. Two ways to get it onto AWS, from simplest to most production-like.

## Option A — AWS Amplify Hosting (easiest, a few clicks)

1. Push this folder to a GitHub/GitLab/CodeCommit repo (or upload the `dist/` folder directly via "Deploy without Git" in the Amplify console).
2. In the AWS Console, go to **AWS Amplify → Host a web app → connect your repo**.
3. Build settings (Amplify auto-detects Vite, but confirm):
   ```yaml
   version: 1
   frontend:
     phases:
       preBuild:
         commands:
           - npm install
       build:
         commands:
           - npm run build
     artifacts:
       baseDirectory: dist
       files:
         - '**/*'
   ```
4. Deploy. Amplify gives you an `https://main.xxxxx.amplifyapp.com` URL with HTTPS and CDN already handled — good enough to share internally for feedback.

## Option B — S3 + CloudFront (matches the target production architecture)

This mirrors the reference architecture from the earlier design doc (CloudFront + S3 static hosting).

```bash
# 1. Build
npm install
npm run build

# 2. Create the bucket (name must be globally unique)
aws s3 mb s3://loads4less-ops-mockup --region eu-west-2

# 3. Upload the built files
aws s3 sync dist/ s3://loads4less-ops-mockup --delete

# 4. Block public bucket access and serve via CloudFront + Origin Access
#    Control instead of a public S3 website endpoint — do this in the
#    console (CloudFront → Create Distribution → S3 origin → OAC) or
#    with a CDK/Terraform stack once you're past the mockup stage.
```

For a quick, throwaway preview only (not for anything beyond internal review), you can instead enable S3 static website hosting directly on the bucket:

```bash
aws s3 website s3://loads4less-ops-mockup --index-document index.html
aws s3api put-bucket-policy --bucket loads4less-ops-mockup --policy '{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "PublicRead",
    "Effect": "Allow",
    "Principal": "*",
    "Action": "s3:GetObject",
    "Resource": "arn:aws:s3:::loads4less-ops-mockup/*"
  }]
}'
```
That gives you `http://loads4less-ops-mockup.s3-website.eu-west-2.amazonaws.com`. Swap to the CloudFront+OAC route in Option B before sharing outside the office, since a public S3 bucket has no HTTPS and no access control.

## Local preview before you upload

```bash
npm install
npm run dev       # http://localhost:5173, live-reloading
# or, to preview the exact production build:
npm run build && npm run preview
```

## What's real vs mocked here

- All UI, navigation, and the stage tracker are fully working React.
- Sign-in (Cognito), Client/Job data (list, create), and Office user management (Admin > Users) now go through the real API — see [`infra/terraform`](infra/terraform/README.md). Requires `.env.local` pointing at a deployed stack (`.env.example` has the template).
- Survey, Quote, Schedule, Tracker and Invoice screens are still UI-only mockups — no persistence for those yet.
