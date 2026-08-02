terraform {
  required_version = ">= 1.5.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # State lives in S3, not on one laptop. Bucket created once by
  # infra/terraform-bootstrap (a separate root module — this config can't
  # create the bucket its own state lives in). Native S3 locking
  # (Terraform >= 1.10) means no DynamoDB lock table to pay for/manage.
  backend "s3" {
    bucket       = "loads4less-terraform-state-103862429757"
    key          = "office-app/terraform.tfstate"
    region       = "eu-west-2"
    use_lockfile = true
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = "loads4less"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

# CloudFront needs an ACM cert in us-east-1 for a *custom* domain. We aren't
# using a custom domain yet (see cloudfront.tf), so this provider alias is
# unused today but left here ready for when a domain is added.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = {
      Project     = "loads4less"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

# SES email *receiving* only exists in a handful of regions — eu-west-2
# (everything else in this stack) isn't one of them. See
# email_receiving.tf for the resources that actually need this.
provider "aws" {
  alias  = "email"
  region = "eu-west-1"

  default_tags {
    tags = {
      Project     = "loads4less"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}
