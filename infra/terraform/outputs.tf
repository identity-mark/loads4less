output "frontend_bucket_name" {
  description = "S3 bucket to sync `npm run build`'s dist/ into."
  value       = aws_s3_bucket.frontend.bucket
}

output "cloudfront_domain_name" {
  description = "Public URL for the office app (HTTPS, default CloudFront cert)."
  value       = "https://${aws_cloudfront_distribution.frontend.domain_name}"
}

output "office_app_domain_cert_validation" {
  description = <<-EOT
    Add EACH of these as a CNAME wherever identity-fabric.com's DNS is
    managed today, before running a full `terraform apply` — ACM won't
    issue the cert until it can resolve this. (Usually just one record.)
  EOT
  value = {
    for dvo in aws_acm_certificate.office_app.domain_validation_options :
    dvo.resource_record_name => dvo.resource_record_value
  }
}

output "office_app_domain_cname_target" {
  description = <<-EOT
    Once the validation record above is live and the cert has issued, add
    office_app_domain (see variables.tf) as a CNAME pointing at this
    value (same DNS provider as above). Both records can safely be added
    in the same sitting — this target doesn't change when the cert
    validates.
  EOT
  value       = aws_cloudfront_distribution.frontend.domain_name
}

output "cloudfront_distribution_id" {
  description = "Needed for cache invalidation after each deploy."
  value       = aws_cloudfront_distribution.frontend.id
}

output "api_endpoint" {
  description = "Base URL for the office API."
  value       = aws_apigatewayv2_stage.default.invoke_url
}

output "office_user_pool_id" {
  value = aws_cognito_user_pool.office.id
}

output "office_app_client_id" {
  value = aws_cognito_user_pool_client.office_app.id
}

output "crew_user_pool_id" {
  value = aws_cognito_user_pool.crew.id
}

output "crew_app_client_id" {
  value = aws_cognito_user_pool_client.crew_app.id
}

output "ciam_user_pool_id" {
  description = "Client self-service portal pool (Phase 3)."
  value       = aws_cognito_user_pool.ciam.id
}

output "ciam_app_client_id" {
  value = aws_cognito_user_pool_client.ciam_portal.id
}

output "db_instance_arn" {
  value = aws_db_instance.main.arn
}

output "db_secret_arn" {
  description = "Secrets Manager ARN holding the RDS master credentials (AWS-managed, auto-rotatable). Only Terraform itself reads this at apply time — see database.tf PRODUCTION TODO #3."
  value       = aws_db_instance.main.master_user_secret[0].secret_arn
}

output "db_endpoint" {
  value = aws_db_instance.main.address
}

output "data_api_lambda_name" {
  description = "For `aws lambda invoke ... --payload '{\"migrate\":true}'` to load infra/db/schema.sql — see README."
  value       = aws_lambda_function.data_api.function_name
}

output "public_site_bucket_name" {
  description = "S3 bucket to sync public-site/ into."
  value       = aws_s3_bucket.public_site.bucket
}

output "public_site_domain_name" {
  description = "Public URL for the marketing site (HTTPS, default CloudFront cert)."
  value       = "https://${aws_cloudfront_distribution.public_site.domain_name}"
}

output "public_site_distribution_id" {
  description = "Needed for cache invalidation after each deploy."
  value       = aws_cloudfront_distribution.public_site.id
}

output "client_portal_bucket_name" {
  description = "S3 bucket to sync client-portal/dist into."
  value       = aws_s3_bucket.client_portal.bucket
}

output "client_portal_domain_name" {
  description = "Public URL for the client portal (HTTPS, default CloudFront cert)."
  value       = "https://${aws_cloudfront_distribution.client_portal.domain_name}"
}

output "client_portal_distribution_id" {
  description = "Needed for cache invalidation after each deploy."
  value       = aws_cloudfront_distribution.client_portal.id
}

output "photos_bucket_name" {
  description = "Public-read bucket for lead/job photos — upload with aws s3 cp, reference by bucket URL."
  value       = aws_s3_bucket.photos.id
}

output "photos_bucket_url" {
  description = "Base URL for objects in the photos bucket, e.g. \"$${this}/leads/<id>/1.jpg\"."
  value       = "https://${aws_s3_bucket.photos.bucket}.s3.${var.aws_region}.amazonaws.com"
}

output "reply_domain_name_servers" {
  description = <<-EOT
    Add ONE NS record at wherever identity-fabric.com's DNS is managed
    today: host "reply", type NS, values = these 4 nameservers. That
    delegates reply.identity-fabric.com to this Route 53 zone (email_receiving.tf)
    without touching any existing record on the bare domain (e.g. Google
    Workspace's MX). MX + TXT verification records are already created in
    the zone itself — nothing else to add manually once delegation is live.
  EOT
  value       = aws_route53_zone.reply.name_servers
}
