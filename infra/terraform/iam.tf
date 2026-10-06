# Two separate least-privilege roles, one per Lambda (lambda_data.tf /
# lambda_users.tf) — they have genuinely different access needs (VPC/RDS vs.
# Cognito admin) and no reason to share a role.

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

# -- data-api: VPC-attached, talks to RDS only ---------------------------

resource "aws_iam_role" "data_api_lambda" {
  name               = "${var.project}-${var.environment}-data-api-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "data_api_lambda_basic_logs" {
  role       = aws_iam_role.data_api_lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Grants ec2:CreateNetworkInterface / DescribeNetworkInterfaces /
# DeleteNetworkInterface — required for Lambda to attach an ENI in our VPC
# subnets at all. Standard AWS-managed policy for any VPC-attached Lambda.
resource "aws_iam_role_policy_attachment" "data_api_lambda_vpc_access" {
  role       = aws_iam_role.data_api_lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"
}

# No Secrets Manager or rds-data permissions here on purpose: this Lambda
# has no internet-reachable path to any AWS API. It authenticates to RDS
# with an IAM database auth token instead — signed locally from this
# role's own credentials, so no network call is needed — which also means
# RDS's automatic master-password rotation can't break it. rds-db:connect
# is scoped to the single `l4l_app` database user.
data "aws_iam_policy_document" "data_api_lambda_rds_connect" {
  statement {
    sid       = "RdsIamConnect"
    effect    = "Allow"
    actions   = ["rds-db:connect"]
    resources = ["arn:aws:rds-db:${var.aws_region}:${data.aws_caller_identity.current.account_id}:dbuser:${aws_db_instance.main.resource_id}/l4l_app"]
  }
}

resource "aws_iam_role_policy" "data_api_lambda_rds_connect" {
  name   = "rds-iam-connect"
  role   = aws_iam_role.data_api_lambda.id
  policy = data.aws_iam_policy_document.data_api_lambda_rds_connect.json
}

# -- users-api: Cognito admin actions on the Office pool only -----------

resource "aws_iam_role" "users_api_lambda" {
  name               = "${var.project}-${var.environment}-users-api-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "users_api_lambda_basic_logs" {
  role       = aws_iam_role.users_api_lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

data "aws_iam_policy_document" "users_api_lambda_office_user_admin" {
  statement {
    sid    = "OfficeUserAdmin"
    effect = "Allow"
    actions = [
      "cognito-idp:ListUsers",
      "cognito-idp:AdminGetUser",
      "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminDeleteUser",
      "cognito-idp:AdminEnableUser",
      "cognito-idp:AdminDisableUser",
      "cognito-idp:AdminAddUserToGroup",
      "cognito-idp:AdminRemoveUserFromGroup",
      "cognito-idp:AdminListGroupsForUser",
    ]
    resources = [aws_cognito_user_pool.office.arn]
  }
}

resource "aws_iam_role_policy" "users_api_lambda_office_user_admin" {
  name   = "${var.project}-${var.environment}-users-api-lambda-office-user-admin"
  role   = aws_iam_role.users_api_lambda.id
  policy = data.aws_iam_policy_document.users_api_lambda_office_user_admin.json
}
