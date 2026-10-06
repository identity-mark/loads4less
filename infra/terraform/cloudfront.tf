# CloudFront in front of the private S3 bucket. Fronted by a custom domain
# (var.office_app_domain) with an ACM cert in us-east-1 — see
# office_app_domain.tf for the cert/validation and outputs.tf for the DNS
# records that need adding wherever that domain's DNS is managed.
#
# Security posture for now, in line with "secure but minimal cost":
#  - S3 has zero public access; only this distribution (via OAC) can read it.
#  - HTTPS is enforced (redirect-to-https); TLS is the CloudFront default cert.
#  - PriceClass_100 keeps edge costs down (see variables.tf).
#  - No WAF attached yet — WAF has a fixed monthly cost even at zero traffic
#    (~$5/mo + per-rule + per-request). Worth adding before this is used
#    outside the office network; noted as a follow-up rather than built now.
#  - The static assets themselves (HTML/JS/CSS) are not secret — the actual
#    client/job data is protected by Cognito-gated calls to the API
#    (see cognito.tf / api_gateway.tf), not by hiding the bundle.

resource "aws_cloudfront_origin_access_control" "frontend" {
  name                              = "${var.project}-${var.environment}-frontend-oac"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_distribution" "frontend" {
  enabled             = true
  is_ipv6_enabled     = true
  default_root_object = "index.html"
  price_class         = var.cloudfront_price_class
  comment             = "${var.project} ${var.environment} office app"
  aliases             = [var.office_app_domain]

  origin {
    domain_name              = aws_s3_bucket.frontend.bucket_regional_domain_name
    origin_id                = "frontend-s3"
    origin_access_control_id = aws_cloudfront_origin_access_control.frontend.id
  }

  default_cache_behavior {
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    target_origin_id       = "frontend-s3"
    viewer_protocol_policy = "redirect-to-https"
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id
  }

  # SPA client-side routing: S3 (via OAC) returns 403 for any path that
  # isn't a real object key (no ListBucket permission granted), so map both
  # 403 and 404 back to index.html and let React Router (or the app's own
  # router) handle the path.
  custom_error_response {
    error_code         = 403
    response_code      = 200
    response_page_path = "/index.html"
  }

  custom_error_response {
    error_code         = 404
    response_code      = 200
    response_page_path = "/index.html"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.office_app.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}
