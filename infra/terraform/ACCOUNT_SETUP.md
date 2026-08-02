# Setting up a new AWS account with IAM access keys

Goal: a dedicated AWS account for Loads4Less, no root-account credentials
used day-to-day, and a single IAM user with programmatic (access key)
credentials for Terraform/CLI use. Simpler to stand up than SSO
federation — the trade-off is a static secret that lives on disk and needs
rotating occasionally, rather than short-lived SSO sessions. Fine to start
with; can move to IAM Identity Center later without redoing anything here.

Steps marked **(you)** need your hands — account/IAM user creation
involves payment details and identity verification I'm not able to do on
your behalf. Steps marked **(me, once ready)** are where I pick back up.

## Phase A — Create the AWS account (you)

1. Go to https://portal.aws.amazon.com/billing/signup.
2. Use a dedicated mailbox for this, not your personal address —
   e.g. `aws-root@identity-fabric.com` (a Workspace alias/group you
   control). This becomes the account's **root user** and should
   basically never be used again after setup.
3. Complete signup: payment method, phone verification, support plan
   (Basic/free is fine to start).
4. Immediately after account creation:
   - Enable MFA on the root user (Account → Security credentials → Assign
     MFA device — an authenticator app is fine).
   - Set a strong root password and store it in a password manager. Don't
     create root access keys — there should be no ongoing reason to use
     root once Identity Center is set up.
5. Note the new account ID.

## Phase B — Create an IAM user for Terraform/CLI (you, console)

Root shouldn't be used day-to-day, and root credentials can't have access
keys restricted the way an IAM user's can — so even in the "just use keys"
version of this, it should be a dedicated IAM user, not root.

1. In the new account: **IAM → Users → Create user**.
   - Name: e.g. `terraform-deployer`.
   - No console access needed unless you also want to browse the AWS
     console as this user — programmatic access is enough for Terraform.
2. Permissions: attach `AdministratorAccess` to start. This is a
   brand-new, single-purpose account, so the blast radius of "too broad"
   is low — worth tightening to just the services this repo touches (S3,
   CloudFront, Cognito, RDS, Lambda, API Gateway, IAM, Secrets Manager,
   CloudWatch Logs) once the first `terraform apply` succeeds and you know
   exactly what's needed.
3. **Security credentials → Create access key → Command Line Interface
   (CLI)**. Download the `.csv` or copy the Access Key ID + Secret Access
   Key somewhere safe (password manager) — the secret is only shown once.

## Phase C — Point the CLI at it (you, then me)

Run this yourself, in your own terminal — the secret access key shouldn't
end up pasted into this chat or anywhere in its history:

```bash
aws configure --profile loads4less
# prompts for: AWS Access Key ID, AWS Secret Access Key, region (eu-west-2), output format (json)
```

Once that's done, tell me and I'll verify with
`aws sts get-caller-identity --profile loads4less` and run
`AWS_PROFILE=loads4less terraform apply` in `infra/terraform` — I never
need to see the key values themselves, just confirmation the profile
works.

Rotate this key periodically (IAM → Users → Security credentials →
deactivate the old one after creating a replacement) since, unlike SSO
sessions, it doesn't expire on its own.
