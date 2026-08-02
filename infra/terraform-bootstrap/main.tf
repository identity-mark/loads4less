# One-time bootstrap: creates the S3 bucket that infra/terraform's own
# state lives in. Deliberately a separate root module with its own (local)
# state — a config can't store its state in a bucket that same config
# creates, so this has to exist first, applied once, and then mostly
# forgotten about.
#
# No DynamoDB lock table: Terraform >= 1.10 supports native S3 locking
# (`use_lockfile = true` on the backend block), which is what
# infra/terraform/versions.tf uses — one less resource to pay for/manage.

terraform {
  required_version = ">= 1.5.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = "eu-west-2"

  default_tags {
    tags = {
      Project   = "loads4less"
      ManagedBy = "terraform"
      Purpose   = "terraform-state-bootstrap"
    }
  }
}

data "aws_caller_identity" "current" {}

# Account ID suffix guarantees a globally-unique bucket name without
# reaching for a random suffix that'd be annoying to type in the backend
# config below.
resource "aws_s3_bucket" "state" {
  bucket = "loads4less-terraform-state-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# S3 allows plain HTTP by default unless a policy explicitly denies it.
# Deny-only — grants nothing, so it can't break Terraform's own access
# (which already talks HTTPS).
data "aws_iam_policy_document" "state_bucket_policy" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]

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

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = data.aws_iam_policy_document.state_bucket_policy.json
}

output "state_bucket_name" {
  value = aws_s3_bucket.state.bucket
}
