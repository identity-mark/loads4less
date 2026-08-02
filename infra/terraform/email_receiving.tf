# Inbound email capture — lets a client's reply land automatically in
# their client_interactions row, instead of the office having to notice it
# in a separate mailbox and re-type it in. See infra/lambda/inbound-email
# for the Lambda that actually parses each message.
#
# Everything here lives in eu-west-1 (provider = aws.email, versions.tf)
# because SES email *receiving* is only available in a handful of AWS
# regions, and eu-west-2 — where the rest of this stack lives — isn't one
# of them. The inbound-email Lambda talks back to the main API over plain
# HTTPS (api_gateway.tf's endpoint is public either way), so this doesn't
# need any cross-region networking, VPC peering, etc. — just two AWS
# regions each doing the part they're actually capable of.
#
# reply_domain (variable, default reply.identity-fabric.com) is a
# dedicated subdomain — its MX record is independent of whatever the bare
# domain already uses for real mail, so this can never interfere with an
# existing mail setup (e.g. Google Workspace) on the parent domain.

resource "random_id" "internal_email_secret" {
  byte_length = 32
}

resource "aws_ses_domain_identity" "reply" {
  provider = aws.email
  domain   = var.reply_domain
}

# A hosted zone for reply_domain specifically — not identity-fabric.com
# itself, which isn't in this AWS account and (per its owner) already has
# its own MX pointed at Google Workspace. Delegating only the "reply"
# subdomain via a single NS record at whoever manages identity-fabric.com
# today means Route 53 becomes authoritative for reply.identity-fabric.com
# alone; the root domain's real mail is never touched, and every record
# this subdomain actually needs can now be managed here instead of
# hand-typed into a third-party DNS UI. Hosted zones are global, not
# regional, so this uses the default provider like everything else that
# isn't specifically SES-receiving or us-east-1-for-ACM.
resource "aws_route53_zone" "reply" {
  name    = var.reply_domain
  comment = "Delegated subdomain of identity-fabric.com — inbound email capture only. See email_receiving.tf."
}

resource "aws_route53_record" "reply_mx" {
  zone_id = aws_route53_zone.reply.zone_id
  name    = var.reply_domain
  type    = "MX"
  ttl     = 300
  records = ["10 inbound-smtp.eu-west-1.amazonaws.com"]
}

resource "aws_route53_record" "reply_verification" {
  zone_id = aws_route53_zone.reply.zone_id
  name    = "_amazonses.${var.reply_domain}"
  type    = "TXT"
  ttl     = 300
  records = [aws_ses_domain_identity.reply.verification_token]
}

# -- Where SES drops the raw MIME message for each inbound email --------

resource "aws_s3_bucket" "inbound_email" {
  provider = aws.email
  bucket   = "${var.project}-${var.environment}-inbound-email"
}

resource "aws_s3_bucket_public_access_block" "inbound_email" {
  provider                = aws.email
  bucket                  = aws_s3_bucket.inbound_email.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "inbound_email" {
  provider = aws.email
  bucket   = aws_s3_bucket.inbound_email.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# Raw emails are only ever needed for the few seconds it takes the Lambda
# below to parse and forward them into client_interactions — the durable
# copy is that Postgres row, not this bucket. Expiring quickly limits how
# long a client's raw correspondence (their email address, message
# content) sits in an extra place, which is also just the right call for
# data minimisation generally.
resource "aws_s3_bucket_lifecycle_configuration" "inbound_email" {
  provider = aws.email
  bucket   = aws_s3_bucket.inbound_email.id

  rule {
    id     = "expire-raw-messages"
    status = "Enabled"

    filter {}

    expiration {
      days = 7
    }
  }
}

data "aws_iam_policy_document" "inbound_email_bucket_policy" {
  statement {
    sid       = "AllowSESPuts"
    effect    = "Allow"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.inbound_email.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["ses.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.inbound_email.arn, "${aws_s3_bucket.inbound_email.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "inbound_email" {
  provider = aws.email
  bucket   = aws_s3_bucket.inbound_email.id
  policy   = data.aws_iam_policy_document.inbound_email_bucket_policy.json
}

# -- SES receipt rule: anything @reply_domain lands in the bucket above --

resource "aws_ses_receipt_rule_set" "main" {
  provider      = aws.email
  rule_set_name = "${var.project}-${var.environment}-inbound"
}

resource "aws_ses_active_receipt_rule_set" "main" {
  provider      = aws.email
  rule_set_name = aws_ses_receipt_rule_set.main.rule_set_name
}

resource "aws_ses_receipt_rule" "to_s3" {
  provider      = aws.email
  name          = "${var.project}-${var.environment}-to-s3"
  rule_set_name = aws_ses_receipt_rule_set.main.rule_set_name
  recipients    = [var.reply_domain]
  enabled       = true
  scan_enabled  = true # SES's built-in spam/virus check ahead of storage

  s3_action {
    bucket_name       = aws_s3_bucket.inbound_email.bucket
    object_key_prefix = "inbound/"
    position          = 1
  }

  depends_on = [aws_s3_bucket_policy.inbound_email]
}

# -- Lambda: parse each object, forward to data-api's internal route ----

resource "aws_iam_role" "inbound_email_lambda" {
  name               = "${var.project}-${var.environment}-inbound-email-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "inbound_email_lambda_basic_logs" {
  role       = aws_iam_role.inbound_email_lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

data "aws_iam_policy_document" "inbound_email_lambda_s3" {
  statement {
    sid       = "ReadInboundEmail"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.inbound_email.arn}/*"]
  }
}

resource "aws_iam_role_policy" "inbound_email_lambda_s3" {
  name   = "${var.project}-${var.environment}-inbound-email-lambda-s3"
  role   = aws_iam_role.inbound_email_lambda.id
  policy = data.aws_iam_policy_document.inbound_email_lambda_s3.json
}

# Unlike data-api/notify-api, this one genuinely needs node_modules in the
# zip — mailparser isn't part of the Lambda Node.js runtime's built-in AWS
# SDK the way @aws-sdk/client-s3 is.
data "archive_file" "inbound_email_lambda" {
  type        = "zip"
  source_dir  = "${path.module}/../lambda/inbound-email"
  output_path = "${path.module}/.build/inbound-email-lambda.zip"
  excludes    = ["package-lock.json"]
}

resource "aws_cloudwatch_log_group" "inbound_email_lambda" {
  provider          = aws.email
  name              = "/aws/lambda/${var.project}-${var.environment}-inbound-email"
  retention_in_days = var.lambda_log_retention_days
}

resource "aws_lambda_function" "inbound_email" {
  provider      = aws.email
  function_name = "${var.project}-${var.environment}-inbound-email"
  role          = aws_iam_role.inbound_email_lambda.arn

  handler = "index.handler"
  runtime = "nodejs20.x"

  filename         = data.archive_file.inbound_email_lambda.output_path
  source_code_hash = data.archive_file.inbound_email_lambda.output_base64sha256

  memory_size = 256
  timeout     = 20

  environment {
    variables = {
      API_BASE_URL          = aws_apigatewayv2_stage.default.invoke_url
      INTERNAL_EMAIL_SECRET = random_id.internal_email_secret.hex
      REPLY_DOMAIN          = var.reply_domain
    }
  }

  depends_on = [aws_cloudwatch_log_group.inbound_email_lambda]
}

resource "aws_lambda_permission" "inbound_email_s3" {
  provider       = aws.email
  statement_id   = "AllowS3Invoke"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.inbound_email.function_name
  principal      = "s3.amazonaws.com"
  source_arn     = aws_s3_bucket.inbound_email.arn
  source_account = data.aws_caller_identity.current.account_id
}

resource "aws_s3_bucket_notification" "inbound_email" {
  provider = aws.email
  bucket   = aws_s3_bucket.inbound_email.id

  lambda_function {
    lambda_function_arn = aws_lambda_function.inbound_email.arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "inbound/"
  }

  depends_on = [aws_lambda_permission.inbound_email_s3]
}
