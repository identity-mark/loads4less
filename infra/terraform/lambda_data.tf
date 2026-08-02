# Clients/Jobs data Lambda — VPC-attached so it can reach the standard RDS
# instance directly (no Data API available outside Aurora — see
# database.tf). This is the one Lambda in the whole stack that pays any
# VPC-related complexity cost; everything else stays outside a VPC.
#
# Unlike the users-api Lambda, this one's zip has to include node_modules —
# it depends on `pg` (node-postgres), which isn't part of the AWS SDK the
# Lambda runtime ships for free. Run `npm install --omit=dev` in
# infra/lambda/data-api before `terraform apply` if node_modules isn't
# already there (already done once for this deploy).

resource "aws_security_group" "lambda_data" {
  name        = "${var.project}-${var.environment}-data-api-lambda"
  description = "data-api Lambda - egress to RDS only (no NAT, so no real internet reachability regardless)"
  vpc_id      = data.aws_vpc.default.id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

data "archive_file" "data_api_lambda" {
  type        = "zip"
  source_dir  = "${path.module}/../lambda/data-api"
  output_path = "${path.module}/.build/data-api-lambda.zip"
}

resource "aws_cloudwatch_log_group" "data_api_lambda" {
  name              = "/aws/lambda/${var.project}-${var.environment}-data-api"
  retention_in_days = var.lambda_log_retention_days
}

# Read once at apply time so the password can be injected as a plain env
# var — see database.tf PRODUCTION TODO #3 for why this Lambda doesn't
# fetch it from Secrets Manager itself at runtime.
data "aws_secretsmanager_secret_version" "db_master" {
  secret_id = aws_db_instance.main.master_user_secret[0].secret_arn
}

resource "aws_lambda_function" "data_api" {
  function_name = "${var.project}-${var.environment}-data-api"
  role          = aws_iam_role.data_api_lambda.arn

  handler = "index.handler"
  runtime = "nodejs20.x"

  filename         = data.archive_file.data_api_lambda.output_path
  source_code_hash = data.archive_file.data_api_lambda.output_base64sha256

  memory_size = 256
  # A little higher than users-api's timeout: VPC-attached Lambdas can have
  # extra ENI-attachment latency on cold start.
  timeout = 20

  vpc_config {
    subnet_ids         = data.aws_subnets.default.ids
    security_group_ids = [aws_security_group.lambda_data.id]
  }

  environment {
    variables = {
      DB_HOST               = aws_db_instance.main.address
      DB_PORT               = tostring(aws_db_instance.main.port)
      DB_NAME               = var.db_name
      DB_USER               = var.db_master_username
      DB_PASSWORD           = jsondecode(data.aws_secretsmanager_secret_version.db_master.secret_string).password
      INTERNAL_EMAIL_SECRET = random_id.internal_email_secret.hex
    }
  }

  depends_on = [aws_cloudwatch_log_group.data_api_lambda]
}

resource "aws_lambda_permission" "data_api_gateway" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.data_api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.office.execution_arn}/*/*"
}
