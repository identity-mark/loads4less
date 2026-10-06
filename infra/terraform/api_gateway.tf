# HTTP API (not REST API) — about 70% cheaper per request than a REST API
# and has everything Phase 1 needs (Lambda proxy integration, JWT
# authorizer, CORS). All data routes require a valid Cognito access token;
# /health is left open for basic uptime checks.

resource "aws_apigatewayv2_api" "office" {
  name          = "${var.project}-${var.environment}-office-api"
  protocol_type = "HTTP"

  cors_configuration {
    allow_origins = var.cors_allowed_origins
    allow_methods = ["GET", "POST", "PATCH", "DELETE", "OPTIONS"]
    allow_headers = ["authorization", "content-type"]
    max_age       = 300
  }
}

# One JWT authorizer per Cognito pool (cognito.tf) — a route can only be
# wired to one authorizer at a time, which is exactly the point: a client
# portal token can never satisfy an office-only route's authorizer, and
# vice versa. Only the office authorizer is actually attached to routes
# today (see `office_authorized_routes` below); crew/ciam are provisioned
# ready for their routes in later phases so adding those routes doesn't
# also require touching Cognito.

resource "aws_apigatewayv2_authorizer" "office" {
  api_id           = aws_apigatewayv2_api.office.id
  authorizer_type  = "JWT"
  name             = "${var.project}-${var.environment}-office-authorizer"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    audience = [aws_cognito_user_pool_client.office_app.id]
    issuer   = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.office.id}"
  }
}

resource "aws_apigatewayv2_authorizer" "crew" {
  api_id           = aws_apigatewayv2_api.office.id
  authorizer_type  = "JWT"
  name             = "${var.project}-${var.environment}-crew-authorizer"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    audience = [aws_cognito_user_pool_client.crew_app.id]
    issuer   = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.crew.id}"
  }
}

resource "aws_apigatewayv2_authorizer" "ciam" {
  api_id           = aws_apigatewayv2_api.office.id
  authorizer_type  = "JWT"
  name             = "${var.project}-${var.environment}-ciam-authorizer"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    audience = [aws_cognito_user_pool_client.ciam_portal.id]
    issuer   = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.ciam.id}"
  }
}

# Two Lambdas (lambda_data.tf / lambda_users.tf) behind the one API — see
# lambda_data.tf's header comment for why the Clients/Jobs routes and the
# Office user-management routes ended up as separate functions.

resource "aws_apigatewayv2_integration" "data_api" {
  api_id                 = aws_apigatewayv2_api.office.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.data_api.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_integration" "users_api" {
  api_id                 = aws_apigatewayv2_api.office.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.users_api.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "health" {
  api_id    = aws_apigatewayv2_api.office.id
  route_key = "GET /health"
  target    = "integrations/${aws_apigatewayv2_integration.data_api.id}"
}

locals {
  # Everything below is office-staff-facing (crew has no frontend calling
  # this API yet — Phase 2). client_portal_routes further down is the
  # client-facing counterpart, wired to aws_apigatewayv2_authorizer.ciam
  # instead of .office.
  data_api_routes = [
    "GET /clients",
    "POST /clients",
    "GET /clients/{clientId}",
    "DELETE /clients/{clientId}",
    "POST /clients/{clientId}/jobs",
    "GET /clients/{clientId}/interactions",
    "POST /clients/{clientId}/interactions",
    "GET /jobs/{jobId}",
    "PATCH /jobs/{jobId}",
    "POST /jobs/{jobId}/events",
    "POST /jobs/{jobId}/inventory",
    "PATCH /jobs/{jobId}/inventory/{itemId}",
    "DELETE /jobs/{jobId}/inventory/{itemId}",
    "POST /jobs/{jobId}/quote-history",
    "POST /jobs/{jobId}/photos",
    # Office-side view of enquiries the public site's form has captured
    # into `leads` (infra/db/schema.sql) — office-authenticated like
    # everything else in this list, unlike POST /public/enquiries itself.
    "GET /leads",
    "PATCH /leads/{leadId}",
    "DELETE /leads/{leadId}",
    "POST /leads/{leadId}/convert",
    # Triggered by the office app's "Send quote to client" action — creates
    # the invite row a client needs to sign into the portal at all (see
    # client_portal_routes below and infra/db/schema.sql).
    "POST /jobs/{jobId}/portal-invite",
  ]

  # The client portal's own routes — a client's ciam token can only ever
  # reach these, never the office/users_api routes above, because it's
  # issued by an entirely different Cognito pool than the office
  # authorizer's audience checks for (cognito.tf). Handlers resolve "which
  # client is this" from the token's own claims (client_portal_users), not
  # from anything in the URL or body — see data-api's getPortalClientId.
  client_portal_routes = [
    "POST /portal/claim",
    "GET /portal/me",
    "GET /portal/jobs/{jobId}",
    "DELETE /portal/jobs/{jobId}/inventory/{itemId}",
    "POST /portal/jobs/{jobId}/accept",
  ]

  # Any authenticated office user can reach these (that's what this
  # authorizer checks), but the Lambda itself further restricts them to
  # callers in the "admin" group. That extra check can't live in API
  # Gateway's native JWT authorizer, which only verifies "is this a valid
  # token", not group membership.
  users_api_routes = [
    "GET /users",
    "POST /users",
    "PATCH /users/{username}",
    "DELETE /users/{username}",
  ]
}

resource "aws_apigatewayv2_route" "data_api" {
  for_each = toset(local.data_api_routes)

  api_id             = aws_apigatewayv2_api.office.id
  route_key          = each.value
  target             = "integrations/${aws_apigatewayv2_integration.data_api.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.office.id
}

resource "aws_apigatewayv2_route" "users_api" {
  for_each = toset(local.users_api_routes)

  api_id             = aws_apigatewayv2_api.office.id
  route_key          = each.value
  target             = "integrations/${aws_apigatewayv2_integration.users_api.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.office.id
}

resource "aws_apigatewayv2_route" "client_portal" {
  for_each = toset(local.client_portal_routes)

  api_id             = aws_apigatewayv2_api.office.id
  route_key          = each.value
  target             = "integrations/${aws_apigatewayv2_integration.data_api.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.ciam.id
}

# Public like POST /public/enquiries below — a prospective portal user has
# no token yet at this point. The token in the URL (high-entropy, emailed
# only to the invited address) is what stands in for auth here; the
# route_settings throttle further down is defence in depth against someone
# trying to brute-force it.
resource "aws_apigatewayv2_route" "portal_invite_lookup" {
  api_id    = aws_apigatewayv2_api.office.id
  route_key = "GET /public/portal/invite/{token}"
  target    = "integrations/${aws_apigatewayv2_integration.data_api.id}"
}

# Office-authenticated (staff triggers this, not the client) — sends the
# actual invite email. Lives on notify-api like public_notify below since
# it's the one that needs SES/internet access; unlike public_notify this
# one requires a signed-in office user, since it's fired from inside the
# office app right after "Send quote to client", not from the public site.
resource "aws_apigatewayv2_route" "portal_invite_notify" {
  api_id             = aws_apigatewayv2_api.office.id
  route_key          = "POST /jobs/{jobId}/portal-invite/notify"
  target             = "integrations/${aws_apigatewayv2_integration.notify_api.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.office.id
}

# Office-authenticated — staff composing an email to a client from their
# record (see infra/lambda/notify-api's /clients/{clientId}/email/send).
resource "aws_apigatewayv2_route" "client_email_send" {
  api_id             = aws_apigatewayv2_api.office.id
  route_key          = "POST /clients/{clientId}/email/send"
  target             = "integrations/${aws_apigatewayv2_integration.notify_api.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.office.id
}

# No JWT authorizer — this is called by the inbound-email Lambda
# (email_receiving.tf), a machine with no Cognito token, not a browser.
# Protected instead by a shared secret the Lambda checks itself (see
# data-api's router) — route_settings below throttles it hard as a second
# layer, same reasoning as the other unauthenticated routes on this API.
resource "aws_apigatewayv2_route" "internal_inbound_email" {
  api_id    = aws_apigatewayv2_api.office.id
  route_key = "POST /internal/inbound-email"
  target    = "integrations/${aws_apigatewayv2_integration.data_api.id}"
}

# The one deliberately public, unauthenticated route on this whole API —
# the marketing site's "Get a quote" form. No JWT authorizer (there's no
# user to authenticate; anyone on the internet can call this by design).
# Writes only to `leads` (see infra/db/schema.sql), never `clients` — see
# lambda_data.tf's createLead for the validation/honeypot that's the actual
# abuse defense; `route_settings` below adds a throttle on top as a second
# layer against volumetric abuse.
resource "aws_apigatewayv2_route" "public_enquiry" {
  api_id    = aws_apigatewayv2_api.office.id
  route_key = "POST /public/enquiries"
  target    = "integrations/${aws_apigatewayv2_integration.data_api.id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.office.id
  name        = "$default"
  auto_deploy = true

  # Deliberately loose default (this is a low-traffic internal tool) with a
  # tighter limit specifically on the one public unauthenticated route.
  default_route_settings {
    throttling_burst_limit = 20
    throttling_rate_limit  = 10
  }

  route_settings {
    route_key              = aws_apigatewayv2_route.public_enquiry.route_key
    throttling_burst_limit = 5
    throttling_rate_limit  = 2
  }

  route_settings {
    route_key              = aws_apigatewayv2_route.public_notify.route_key
    throttling_burst_limit = 5
    throttling_rate_limit  = 2
  }

  route_settings {
    route_key              = aws_apigatewayv2_route.portal_invite_lookup.route_key
    throttling_burst_limit = 5
    throttling_rate_limit  = 2
  }

  route_settings {
    route_key              = aws_apigatewayv2_route.internal_inbound_email.route_key
    throttling_burst_limit = 5
    throttling_rate_limit  = 2
  }

  # No access-log group here to avoid an extra always-on CloudWatch Logs
  # cost — the Lambdas' own log groups (lambda_data.tf / lambda_users.tf)
  # already capture per-request behaviour. Add access logs if/when audit
  # requirements need gateway-level logging independent of the Lambdas.
}
