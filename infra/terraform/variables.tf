variable "aws_region" {
  description = "AWS region for all resources (London, matches DEPLOY.md)."
  type        = string
  default     = "eu-west-2"
}

variable "environment" {
  description = "Environment name, used in resource names/tags."
  type        = string
  default     = "dev"
}

variable "project" {
  description = "Short project slug used as a prefix for resource names."
  type        = string
  default     = "loads4less"
}

# ---------------------------------------------------------------------------
# Frontend / CloudFront
# ---------------------------------------------------------------------------

variable "office_app_domain" {
  description = <<-EOT
    Custom domain for the office app (Ops Console), fronted by CloudFront
    (see cloudfront.tf, office_app_domain.tf). Must be a subdomain, not a
    bare apex — CloudFront needs a CNAME/ALIAS target, and a bare apex
    can't CNAME unless the DNS provider specifically supports ALIAS/ANAME.
  EOT
  type        = string
  default     = "app.identity-fabric.com"
}

variable "cloudfront_price_class" {
  description = <<-EOT
    CloudFront price class. PriceClass_100 = North America + Europe edge
    locations only — cheapest option and fine for a UK-based staff app.
    Use PriceClass_All if you later need low latency in Asia/South America too.
  EOT
  type        = string
  default     = "PriceClass_100"
}

# ---------------------------------------------------------------------------
# Database (standard RDS PostgreSQL — see database.tf's header comment and
# PRODUCTION TODO for why this isn't Aurora Serverless v2, and when to
# switch back)
# ---------------------------------------------------------------------------

variable "db_name" {
  description = "Database name created inside the RDS instance."
  type        = string
  default     = "loads4less"
}

variable "db_master_username" {
  description = "Master username for the RDS instance."
  type        = string
  default     = "l4l_admin"
}

variable "db_instance_class" {
  description = <<-EOT
    RDS instance class. db.t4g.micro is the classic AWS Free Tier instance
    class (750 hrs/month free for 12 months on an eligible account) and is
    plenty for Phase 1 office-hours traffic. Raise once real load shows up
    or once off Free Tier and moving to Aurora Serverless v2 (see the
    PRODUCTION TODO in database.tf) makes more sense than a bigger fixed
    instance.
  EOT
  type        = string
  default     = "db.t4g.micro"
}

variable "db_allocated_storage" {
  description = "Storage in GB. 20 is the Free Tier ceiling for gp3/gp2 storage."
  type        = number
  default     = 20
}

variable "db_backup_retention_days" {
  description = <<-EOT
    Automated backup retention in days. Default of 1 is deliberate, not
    just "short to limit cost" — this AWS account is still within its
    Free Tier window, which rejects any Aurora cluster requesting more
    than 1 day of backup retention (confirmed by a failed apply). Raise
    once the account is off Free Tier and longer retention is wanted.
  EOT
  type        = number
  default     = 1
}

variable "db_deletion_protection" {
  description = "Set true once this holds real data you can't afford to lose to a fat-fingered `terraform destroy`."
  type        = bool
  default     = false
}

variable "db_skip_final_snapshot" {
  description = "Skip the final snapshot on destroy. Fine for dev, flip to false once real data is in here."
  type        = bool
  default     = true
}

# ---------------------------------------------------------------------------
# Lambda / API
# ---------------------------------------------------------------------------

variable "lambda_log_retention_days" {
  description = "CloudWatch log retention for Lambda + API Gateway logs, kept short to control log storage cost."
  type        = number
  default     = 14
}

# The "eu." prefix is a cross-region inference profile, not a plain model
# ID — required for on-demand invocation of newer Anthropic models on
# Bedrock (confirmed live: calling the bare model ID returns "on-demand
# throughput isn't supported"). Haiku over Sonnet/Opus by default since
# this needs to feel instant while the surveyor is standing in front of
# the customer, not because vision quality was found lacking — bump this
# if detection accuracy turns out to matter more than speed in practice.
variable "bedrock_model_id" {
  description = "Bedrock inference profile ID for the survey-photo vision model (must be an inference profile, not a bare foundation-model ID, for models that require one)."
  type        = string
  default     = "eu.anthropic.claude-haiku-4-5-20251001-v1:0"
}

variable "cors_allowed_origins" {
  description = <<-EOT
    Origins allowed to call the API. Defaults to a placeholder — set this to
    the CloudFront domain output once known, or a custom domain later.
    Kept as an explicit variable rather than "*" so the API isn't callable
    from arbitrary sites once it holds client data.
  EOT
  type        = list(string)
  default     = ["http://localhost:5173"]
}

# ---------------------------------------------------------------------------
# Email notifications (public enquiry form)
# ---------------------------------------------------------------------------

variable "ses_from_email" {
  description = <<-EOT
    Verified SES sender address for outbound enquiry emails (both the
    enquirer's confirmation and the office's new-enquiry alert are sent
    From: this address). Must be an address you actually control — Terraform
    only requests verification; AWS emails that address a link that has to
    be clicked before sending works at all. Defaults to a real address for
    initial testing — swap for a proper "enquiries@yourdomain" once that
    domain is verified in SES (a bigger step: DNS records, not just an
    email click — worth doing before this is genuinely public-facing).
  EOT
  type        = string
  default     = "mark.denmar@gmail.com"
}

variable "office_notify_email" {
  description = <<-EOT
    Where new-enquiry notification emails go. While the SES account is in
    sandbox mode (the default for a new AWS account — see
    infra/terraform/README.md), this also has to be a verified address, same
    as ses_from_email. Move to a real shared inbox once one exists.
  EOT
  type        = string
  default     = "mark.denmar@gmail.com"
}

# ---------------------------------------------------------------------------
# Inbound email capture (client interaction log)
# ---------------------------------------------------------------------------

variable "reply_domain" {
  description = <<-EOT
    Subdomain used only as the Reply-To on emails sent to clients, and for
    receiving their replies back (see email_receiving.tf). Deliberately a
    dedicated subdomain, not the bare domain — its MX record is set
    independently of whatever the bare domain already uses for real mail
    (e.g. Google Workspace), so this can never interfere with it. Requires
    manually adding the MX + TXT records Terraform outputs after apply —
    this domain's DNS isn't in this AWS account, so it can't be automated.
  EOT
  type        = string
  default     = "reply.identity-fabric.com"
}
