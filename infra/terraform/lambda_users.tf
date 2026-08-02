# Office user-management Lambda (admin-only /users routes) — Cognito only,
# not VPC-attached, no networking changes from the original single-Lambda
# design. Node.js 20's Lambda runtime ships the full AWS SDK v3, including
# @aws-sdk/client-cognito-identity-provider, so no node_modules need
# bundling into this one's zip.

data "archive_file" "users_api_lambda" {
  type        = "zip"
  source_dir  = "${path.module}/../lambda/users-api"
  output_path = "${path.module}/.build/users-api-lambda.zip"
  excludes    = ["package.json", "node_modules"]
}

resource "aws_cloudwatch_log_group" "users_api_lambda" {
  name              = "/aws/lambda/${var.project}-${var.environment}-users-api"
  retention_in_days = var.lambda_log_retention_days
}

resource "aws_lambda_function" "users_api" {
  function_name = "${var.project}-${var.environment}-users-api"
  role          = aws_iam_role.users_api_lambda.arn

  handler = "index.handler"
  runtime = "nodejs20.x"

  filename         = data.archive_file.users_api_lambda.output_path
  source_code_hash = data.archive_file.users_api_lambda.output_base64sha256

  memory_size = 256
  timeout     = 15

  environment {
    variables = {
      OFFICE_USER_POOL_ID = aws_cognito_user_pool.office.id
    }
  }

  depends_on = [aws_cloudwatch_log_group.users_api_lambda]
}

resource "aws_lambda_permission" "users_api_gateway" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.users_api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.office.execution_arn}/*/*"
}
