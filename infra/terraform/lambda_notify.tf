# Enquiry notification Lambda + SES — sends the confirmation email to
# whoever submits the public site's quote form, plus a heads-up to the
# office. Not VPC-attached (see lambda_notify's index.mjs header comment
# for why: SES needs internet access, which the DB-writing data-api
# Lambda deliberately doesn't have).

resource "aws_ses_email_identity" "notify" {
  for_each = toset(distinct([var.ses_from_email, var.office_notify_email]))
  email    = each.value
}

resource "aws_iam_role" "notify_api_lambda" {
  name               = "${var.project}-${var.environment}-notify-api-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "notify_api_lambda_basic_logs" {
  role       = aws_iam_role.notify_api_lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Resource is "*" rather than scoped to the sender identity's own ARN —
# tried that first, and it turns out SES evaluates ses:SendEmail's IAM
# resource against the *destination* address too (confirmed by a real
# AccessDenied naming the recipient's identity ARN, not the sender's, when
# this was scoped narrowly). Recipients can't be known ahead of time, so
# there's no resource ARN to scope to here — the real access control for
# who this can actually reach is SES's own verified-identity/sandbox
# enforcement, not IAM.
data "aws_iam_policy_document" "notify_api_lambda_ses" {
  statement {
    sid       = "SendEmail"
    effect    = "Allow"
    actions   = ["ses:SendEmail", "ses:SendRawEmail"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "notify_api_lambda_ses" {
  name   = "${var.project}-${var.environment}-notify-api-lambda-ses"
  role   = aws_iam_role.notify_api_lambda.id
  policy = data.aws_iam_policy_document.notify_api_lambda_ses.json
}

data "archive_file" "notify_api_lambda" {
  type        = "zip"
  source_dir  = "${path.module}/../lambda/notify-api"
  output_path = "${path.module}/.build/notify-api-lambda.zip"
  excludes    = ["package.json", "node_modules"]
}

resource "aws_cloudwatch_log_group" "notify_api_lambda" {
  name              = "/aws/lambda/${var.project}-${var.environment}-notify-api"
  retention_in_days = var.lambda_log_retention_days
}

resource "aws_lambda_function" "notify_api" {
  function_name = "${var.project}-${var.environment}-notify-api"
  role          = aws_iam_role.notify_api_lambda.arn

  handler = "index.handler"
  runtime = "nodejs20.x"

  filename         = data.archive_file.notify_api_lambda.output_path
  source_code_hash = data.archive_file.notify_api_lambda.output_base64sha256

  memory_size = 256
  timeout     = 10

  environment {
    variables = {
      SES_FROM_EMAIL      = var.ses_from_email
      OFFICE_NOTIFY_EMAIL = var.office_notify_email
      PUBLIC_SITE_URL     = "https://${aws_cloudfront_distribution.public_site.domain_name}"
      OFFICE_APP_URL      = "https://${aws_cloudfront_distribution.frontend.domain_name}"
      REPLY_DOMAIN        = var.reply_domain
    }
  }

  depends_on = [aws_cloudwatch_log_group.notify_api_lambda]
}

resource "aws_lambda_permission" "notify_api_gateway" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.notify_api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.office.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "notify_api" {
  api_id                 = aws_apigatewayv2_api.office.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.notify_api.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "public_notify" {
  api_id    = aws_apigatewayv2_api.office.id
  route_key = "POST /public/enquiries/notify"
  target    = "integrations/${aws_apigatewayv2_integration.notify_api.id}"
}
