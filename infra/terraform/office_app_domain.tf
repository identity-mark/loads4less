# Custom domain for the office app (Ops Console) — lets staff reach the
# MoveMan-alternative tool at a real URL instead of the raw *.cloudfront.net
# one. CloudFront requires a custom-domain cert to live in us-east-1
# regardless of which region the distribution itself serves from, hence
# `provider = aws.us_east_1` (see versions.tf, added for exactly this).
#
# identity-fabric.com's DNS isn't in this AWS account (same situation as
# reply_domain in email_receiving.tf). Unlike that case, this domain only
# ever needs two static records — not an ongoing set — so this doesn't
# delegate a whole Route 53 zone, just surfaces the two records as outputs
# for whoever manages that DNS to add by hand (see outputs.tf).

resource "aws_acm_certificate" "office_app" {
  provider          = aws.us_east_1
  domain_name       = var.office_app_domain
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

# Deliberately NOT applied in the same pass as the cert request — ACM
# can't issue the cert until the validation CNAME below is live in real
# DNS, which only happens after a human adds it. Apply this stack first
# with `-target=aws_acm_certificate.office_app` to get that record without
# this resource blocking on DNS that doesn't exist yet, then apply
# everything once the record's been added.
resource "aws_acm_certificate_validation" "office_app" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.office_app.arn
  validation_record_fqdns = [for r in aws_acm_certificate.office_app.domain_validation_options : r.resource_record_name]
}
