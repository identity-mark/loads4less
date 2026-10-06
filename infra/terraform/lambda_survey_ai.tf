# In-person AI survey: the owner photographs a room in front of the
# customer, this Lambda stores the photo (infra/terraform/photos.tf's
# public bucket — same one leads/jobs already use for photo_urls) and asks
# a Bedrock vision model to itemise it. Not VPC-attached, same reasoning as
# notify-api: Bedrock and S3 are both public AWS APIs, and this Lambda has
# no need to reach the DB directly — accepted items get added through the
# existing POST /jobs/{jobId}/inventory route (data-api) from the browser,
# same as every other way an inventory row gets created.

resource "aws_iam_role" "survey_ai_lambda" {
  name               = "${var.project}-${var.environment}-survey-ai-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "survey_ai_lambda_basic_logs" {
  role       = aws_iam_role.survey_ai_lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Scoped to Anthropic models only (not all of Bedrock) — foundation-model
# ARNs carry no account ID and a cross-region inference profile can route
# to any region in its geography, so the region is wildcarded on that ARN
# rather than pinned to eu-west-2 (the inference-profile ARN itself IS
# pinned, since that resource really does only exist in this account/region).
data "aws_iam_policy_document" "survey_ai_lambda_bedrock" {
  statement {
    sid    = "InvokeAnthropicModels"
    effect = "Allow"
    actions = [
      "bedrock:InvokeModel",
      "bedrock:InvokeModelWithResponseStream",
    ]
    resources = [
      "arn:aws:bedrock:*::foundation-model/anthropic.*",
      "arn:aws:bedrock:${var.aws_region}:${data.aws_caller_identity.current.account_id}:inference-profile/*",
    ]
  }

  # Anthropic models on Bedrock are fulfilled through AWS Marketplace under
  # the hood — without these, InvokeModel fails with AccessDeniedException
  # ("not authorized to perform the required AWS Marketplace actions"),
  # confirmed live via CloudWatch logs, distinct from (and in addition to)
  # the account-level Anthropic use-case-details submission. Marketplace's
  # subscription APIs don't support resource-level scoping, hence "*".
  statement {
    sid    = "SubscribeToBedrockMarketplaceModels"
    effect = "Allow"
    actions = [
      "aws-marketplace:ViewSubscriptions",
      "aws-marketplace:Subscribe",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "survey_ai_lambda_bedrock" {
  name   = "${var.project}-${var.environment}-survey-ai-lambda-bedrock"
  role   = aws_iam_role.survey_ai_lambda.id
  policy = data.aws_iam_policy_document.survey_ai_lambda_bedrock.json
}

data "aws_iam_policy_document" "survey_ai_lambda_s3" {
  statement {
    sid       = "UploadSurveyPhotos"
    effect    = "Allow"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.photos.arn}/jobs/*"]
  }
}

resource "aws_iam_role_policy" "survey_ai_lambda_s3" {
  name   = "${var.project}-${var.environment}-survey-ai-lambda-s3"
  role   = aws_iam_role.survey_ai_lambda.id
  policy = data.aws_iam_policy_document.survey_ai_lambda_s3.json
}

# node_modules IS bundled (only the lockfile excluded) — @aws-sdk/client-
# bedrock-runtime isn't part of the Lambda Node.js runtime's built-in SDK
# the way client-ses/client-s3 are, so it has to travel in the zip. Same
# pattern as inbound-email, the only other Lambda here with a real
# third-party dependency.
data "archive_file" "survey_ai_lambda" {
  type        = "zip"
  source_dir  = "${path.module}/../lambda/survey-ai"
  output_path = "${path.module}/.build/survey-ai-lambda.zip"
  excludes    = ["package-lock.json"]
}

resource "aws_cloudwatch_log_group" "survey_ai_lambda" {
  name              = "/aws/lambda/${var.project}-${var.environment}-survey-ai"
  retention_in_days = var.lambda_log_retention_days
}

resource "aws_lambda_function" "survey_ai" {
  function_name = "${var.project}-${var.environment}-survey-ai"
  role          = aws_iam_role.survey_ai_lambda.arn

  handler = "index.handler"
  runtime = "nodejs20.x"

  filename         = data.archive_file.survey_ai_lambda.output_path
  source_code_hash = data.archive_file.survey_ai_lambda.output_base64sha256

  memory_size = 512
  # Capped at 28s, not higher — API Gateway's HTTP API integration timeout
  # is a fixed, non-configurable 30s ceiling (unlike REST APIs, this can't
  # be raised), so anything longer here would just be dead time the caller
  # never gets to see: API Gateway cuts the connection at 30s regardless
  # of what this function is still doing. 28s leaves it a couple of
  # seconds to hit its own graceful timeout (see index.mjs's Bedrock
  # client requestTimeout) and return a real response first.
  timeout = 28

  environment {
    variables = {
      PHOTOS_BUCKET     = aws_s3_bucket.photos.id
      PHOTOS_BUCKET_URL = "https://${aws_s3_bucket.photos.bucket}.s3.${var.aws_region}.amazonaws.com"
      BEDROCK_MODEL_ID  = var.bedrock_model_id
    }
  }

  depends_on = [aws_cloudwatch_log_group.survey_ai_lambda]
}

resource "aws_lambda_permission" "survey_ai_gateway" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.survey_ai.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.office.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "survey_ai" {
  api_id                 = aws_apigatewayv2_api.office.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.survey_ai.invoke_arn
  payload_format_version = "2.0"
}

# Office-authenticated, same as every other /jobs/{jobId}/... route — this
# is a staff tool used during a live survey, not something a client ever
# calls.
resource "aws_apigatewayv2_route" "survey_photo_analyze" {
  api_id             = aws_apigatewayv2_api.office.id
  route_key          = "POST /jobs/{jobId}/survey-photos/analyze"
  target             = "integrations/${aws_apigatewayv2_integration.survey_ai.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.office.id
}
