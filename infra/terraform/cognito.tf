# Three separate Cognito user pools, one per trust boundary — this is the
# "somehow" for keeping clients apart from staff/crew: a client's token is
# issued by, and only valid against, an entirely different identity store
# and JWT issuer than staff/crew tokens. There's no shared user directory
# for a bug or misconfiguration to leak across. Matches the architecture
# doc's Section 9 ("Cognito: auth: staff / crew / client pools, separate").
#
# All pools are free for the first 50,000 MAU *combined across the whole
# AWS account*, not per pool — worth knowing once the client portal
# (Phase 3) is live and client volume could dwarf staff/crew headcount.
#
# The SPA(s) authenticate directly against Cognito (no Hosted UI domain,
# which would need its own setup/cost); the API Gateway JWT authorizers
# (api_gateway.tf) are what actually enforce this — a logged-out visitor
# can load the static bundle from CloudFront but every data call to the
# API will be rejected without a valid token from the right pool.

# ---------------------------------------------------------------------------
# Office pool — Standard / Supervisor / Admin
# ---------------------------------------------------------------------------
# Office accounts are created by an admin (office manager), not self-signup.
# Role is modelled as Cognito Groups: membership shows up as a
# `cognito:groups` claim in the ID/access token, which the API Lambda can
# read to decide what a given Standard/Supervisor/Admin user is allowed to
# do. No specific per-route rules exist yet — add them in the Lambda once
# the actual Standard vs Supervisor vs Admin boundaries are defined.

resource "aws_cognito_user_pool" "office" {
  name = "${var.project}-${var.environment}-office"

  password_policy {
    minimum_length    = 12
    require_lowercase = true
    require_uppercase = true
    require_numbers   = true
    require_symbols   = false
  }

  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
}

resource "aws_cognito_user_pool_client" "office_app" {
  name         = "${var.project}-${var.environment}-office-app"
  user_pool_id = aws_cognito_user_pool.office.id

  # Public SPA client — no client secret (a secret can't be kept safe in
  # browser-delivered JS anyway).
  generate_secret = false

  explicit_auth_flows = [
    "ALLOW_USER_SRP_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
  ]

  access_token_validity  = 1
  id_token_validity      = 1
  refresh_token_validity = 30

  token_validity_units {
    access_token  = "hours"
    id_token      = "hours"
    refresh_token = "days"
  }

  prevent_user_existence_errors = "ENABLED"
}

# Precedence: lower number wins when a user is in more than one group.
# Ordered so Admin > Supervisor > Standard if that's ever needed (e.g. for
# an Identity Pool role mapping later) — doesn't affect anything today.
resource "aws_cognito_user_group" "office_admin" {
  name         = "admin"
  user_pool_id = aws_cognito_user_pool.office.id
  description  = "Full office access, including managing other office users."
  precedence   = 10
}

resource "aws_cognito_user_group" "office_supervisor" {
  name         = "supervisor"
  user_pool_id = aws_cognito_user_pool.office.id
  description  = "Team leads: everything Standard can do, plus oversight actions (e.g. quote overrides, reassigning jobs)."
  precedence   = 20
}

resource "aws_cognito_user_group" "office_standard" {
  name         = "standard"
  user_pool_id = aws_cognito_user_pool.office.id
  description  = "Day-to-day office staff: clients, jobs, quotes, scheduling."
  precedence   = 30
}

# Deliberately the lowest precedence / most restricted group — a field
# surveyor's app experience (src/App.jsx SurveyorHomeView etc.) is gated to
# this group alone, not layered on top of Standard, since the whole point
# is that this role shouldn't see the rest of the client book or
# financials at all. Enforcement today is frontend-only (same as every
# other office role — see users-api's comment on OFFICE_ROLES); nothing in
# data-api or users-api yet blocks a surveyor's token from calling a
# non-survey route directly.
resource "aws_cognito_user_group" "office_surveyor" {
  name         = "surveyor"
  user_pool_id = aws_cognito_user_pool.office.id
  description  = "Field surveyors: create/continue in-person surveys only. No client book, quotes, or financials."
  precedence   = 40
}

# ---------------------------------------------------------------------------
# Removals Crew pool
# ---------------------------------------------------------------------------
# Separate from Office for the same reason clients are separate: crew are a
# different trust boundary (field devices, higher loss/theft exposure) and
# should only ever be able to reach crew-scoped API routes, never office
# data wholesale. Admin-created like Office — crew accounts are provisioned
# by the business, not self-registered. A single "removal_crew" group for
# now, per what was asked for; add e.g. a "crew_lead" group later the same
# way if that distinction shows up.

resource "aws_cognito_user_pool" "crew" {
  name = "${var.project}-${var.environment}-crew"

  password_policy {
    minimum_length    = 10
    require_lowercase = true
    require_uppercase = true
    require_numbers   = true
    require_symbols   = false
  }

  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
}

resource "aws_cognito_user_pool_client" "crew_app" {
  name         = "${var.project}-${var.environment}-crew-app"
  user_pool_id = aws_cognito_user_pool.crew.id

  generate_secret = false

  explicit_auth_flows = [
    "ALLOW_USER_SRP_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
  ]

  # Longer-lived than the office app's tokens: crew are on a shift-length
  # job in the field, often on poor signal (see architecture doc Section 4
  # — offline-capable crew app) — forcing a re-login mid-job to refresh an
  # hour-old token is a worse trade-off out there than it is in an office.
  access_token_validity  = 12
  id_token_validity      = 12
  refresh_token_validity = 30

  token_validity_units {
    access_token  = "hours"
    id_token      = "hours"
    refresh_token = "days"
  }

  prevent_user_existence_errors = "ENABLED"
}

resource "aws_cognito_user_group" "crew_removal_crew" {
  name         = "removal_crew"
  user_pool_id = aws_cognito_user_pool.crew.id
  description  = "Field crew: job stage updates, event logging via the crew app."
  precedence   = 10
}

# ---------------------------------------------------------------------------
# CIAM pool — client self-service portal
# ---------------------------------------------------------------------------
# Deliberately the most different of the three: self-signup enabled (this
# is the public-facing client portal from architecture doc Section 6, not
# an internal tool), no groups/roles — a client is just a client. Slightly
# more relaxed password policy fits a consumer-facing signup flow better
# than the staff/crew minimums; still enforced, just less friction.

resource "aws_cognito_user_pool" "ciam" {
  name = "${var.project}-${var.environment}-ciam"

  password_policy {
    minimum_length    = 10
    require_lowercase = true
    require_uppercase = false
    require_numbers   = true
    require_symbols   = false
  }

  # Self-service signup — the whole point of this pool.
  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
}

resource "aws_cognito_user_pool_client" "ciam_portal" {
  name         = "${var.project}-${var.environment}-client-portal"
  user_pool_id = aws_cognito_user_pool.ciam.id

  generate_secret = false

  explicit_auth_flows = [
    "ALLOW_USER_SRP_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
  ]

  access_token_validity  = 1
  id_token_validity      = 1
  refresh_token_validity = 30

  token_validity_units {
    access_token  = "hours"
    id_token      = "hours"
    refresh_token = "days"
  }

  prevent_user_existence_errors = "ENABLED"
}
