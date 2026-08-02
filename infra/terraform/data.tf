# We deliberately reuse the account's default VPC/subnets rather than
# creating a new VPC. Only the data-api Lambda and the RDS instance actually
# sit inside it (see lambda_data.tf / database.tf for why); the users-api
# Lambda, API Gateway, Cognito, S3/CloudFront are all outside any VPC.

data "aws_caller_identity" "current" {}

data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}
