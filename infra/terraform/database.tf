# Standard (non-Aurora) RDS PostgreSQL — not the Aurora Serverless v2 +
# Data API setup this started as. Changed because this AWS account is on
# a "FREE" account plan (a newer AWS safeguard, distinct from classic Free
# Tier — see `aws freetier get-account-plan-state`) that rejects Aurora
# cluster creation entirely unless you opt into AWS's restrictive "express
# configuration" mode, which Terraform's AWS provider doesn't yet support.
# Standard RDS instances aren't subject to that restriction and are the
# classic Free Tier path (750 hrs/month of db.t4g.micro, 20GB storage, for
# 12 months on an eligible account).
#
# Real trade-off, not a free lunch: standard RDS has no Data API, so the
# Lambda needs a genuine TCP connection to it, which means that Lambda has
# to run inside this VPC (see lambda_data.tf) — see the PRODUCTION TODO at
# the bottom of this file for what to revisit once this account is off the
# FREE plan.

resource "aws_db_subnet_group" "main" {
  name       = "${var.project}-${var.environment}"
  subnet_ids = data.aws_subnets.default.ids
}

resource "aws_security_group" "db" {
  name        = "${var.project}-${var.environment}-db"
  description = "Standard RDS instance - ingress only from the VPC-attached data-api Lambda, on the Postgres port"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description     = "Postgres from the data-api Lambda"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.lambda_data.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

data "aws_rds_engine_version" "postgres" {
  engine = "postgres"
  latest = true
}

resource "aws_db_instance" "main" {
  identifier = "${var.project}-${var.environment}"

  engine         = "postgres"
  engine_version = data.aws_rds_engine_version.postgres.version
  instance_class = var.db_instance_class

  allocated_storage = var.db_allocated_storage
  storage_type      = "gp3"
  storage_encrypted = true

  db_name  = var.db_name
  username = var.db_master_username

  manage_master_user_password = true

  # Lets the data-api Lambda authenticate with a short-lived token signed by
  # its IAM role instead of the master password, which RDS rotates on its
  # own schedule (see lambda_data.tf / iam.tf).
  iam_database_authentication_enabled = true

  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.db.id]
  publicly_accessible    = false
  multi_az               = false

  backup_retention_period   = var.db_backup_retention_days
  deletion_protection       = var.db_deletion_protection
  skip_final_snapshot       = var.db_skip_final_snapshot
  final_snapshot_identifier = var.db_skip_final_snapshot ? null : "${var.project}-${var.environment}-final"

  # No standby, no read replica, no Performance Insights — Phase 1 minimum.
  # See the PRODUCTION TODO below.
}

# ---------------------------------------------------------------------------
# PRODUCTION TODO — this whole file is a Phase 1 / Free-Tier compromise.
# Before this holds real customer data at real load, revisit:
#
#  1. Move back to Aurora PostgreSQL Serverless v2 + the RDS Data API once
#     either (a) this AWS account is off the "FREE" account plan
#     (`aws freetier upgrade-account-plan --account-plan-type PAID`), or
#     (b) the Terraform AWS provider adds support for Aurora's
#     `--with-express-configuration` creation path. Data API is what let
#     the Lambda avoid being VPC-attached at all (see lambda_data.tf) —
#     reverting removes an entire category of networking complexity.
#  2. If staying on standard RDS: turn on Multi-AZ (`multi_az = true`) —
#     right now a single AZ failure takes the database down.
#  3. (Resolved) The Lambda no longer holds a DB password at all — it uses
#     RDS IAM database authentication as the dedicated `l4l_app` user (see
#     iam.tf and lambda_data.tf), so it needs no Secrets Manager endpoint
#     and is unaffected by RDS's automatic master-password rotation. The
#     `l4l_app` user currently holds the master role's privileges; tighten
#     that to least-privilege grants when convenient.
#  4. TLS to the DB currently uses `rejectUnauthorized: false` (encrypts
#     the connection but doesn't verify RDS's certificate). Bundle the
#     RDS CA bundle and validate properly.
#  5. `backup_retention_period` is pinned to `var.db_backup_retention_days`
#     (default 1) purely because that's the FREE-plan ceiling — raise it
#     once that restriction no longer applies.
# ---------------------------------------------------------------------------
