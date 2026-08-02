# The client portal (client-portal/ at repo root) — a third S3 + CloudFront
# pair, separate from both the office console (s3_frontend.tf /
# cloudfront.tf) and the public marketing site (public_site.tf). Same
# reasoning as those two: a genuinely different trust boundary (invited,
# authenticated clients — not staff, not anonymous visitors) deserves its
# own origin, so a bug or misconfiguration in one app's static bundle can't
# leak into another's. Unlike public-site, this *is* a built SPA (React,
# Cognito ciam auth, client-side routing) — hence the 404->index.html
# rewrite below, same trick used for real by an SPA rather than just
# copied out of caution.

resource "aws_s3_bucket" "client_portal" {
  bucket = "${var.project}-${var.environment}-client-portal"
}

resource "aws_s3_bucket_public_access_block" "client_portal" {
  bucket                  = aws_s3_bucket.client_portal.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "client_portal" {
  bucket = aws_s3_bucket.client_portal.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "client_portal" {
  bucket = aws_s3_bucket.client_portal.id

  rule {
    id     = "expire-noncurrent-versions"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 30
    }
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "client_portal" {
  bucket = aws_s3_bucket.client_portal.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

data "aws_iam_policy_document" "client_portal_bucket_policy" {
  statement {
    sid       = "AllowCloudFrontOAC"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.client_portal.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.client_portal.arn]
    }
  }

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.client_portal.arn, "${aws_s3_bucket.client_portal.arn}/*"]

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

resource "aws_s3_bucket_policy" "client_portal" {
  bucket = aws_s3_bucket.client_portal.id
  policy = data.aws_iam_policy_document.client_portal_bucket_policy.json
}

resource "aws_cloudfront_origin_access_control" "client_portal" {
  name                              = "${var.project}-${var.environment}-client-portal-oac"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_distribution" "client_portal" {
  enabled             = true
  is_ipv6_enabled     = true
  default_root_object = "index.html"
  price_class         = var.cloudfront_price_class
  comment             = "${var.project} ${var.environment} client portal"

  origin {
    domain_name              = aws_s3_bucket.client_portal.bucket_regional_domain_name
    origin_id                = "client-portal-s3"
    origin_access_control_id = aws_cloudfront_origin_access_control.client_portal.id
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "client-portal-s3"
    viewer_protocol_policy = "redirect-to-https"
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id
  }

  # Client-side routes (e.g. /invite/<token>, /login) aren't real S3 keys —
  # this sends every unmatched path back to index.html so the SPA's own
  # router can read the URL and render the right screen. Both codes are
  # needed: an OAC-fronted private bucket returns 403 (not 404) for a
  # missing key, to avoid leaking which keys exist to an unauthenticated
  # caller — S3's behavior, not a CloudFront quirk.
  custom_error_response {
    error_code         = 404
    response_code      = 200
    response_page_path = "/index.html"
  }

  custom_error_response {
    error_code         = 403
    response_code      = 200
    response_page_path = "/index.html"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}
