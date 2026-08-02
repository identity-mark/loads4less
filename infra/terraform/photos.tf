# Public-read bucket for lead/job photos (enquiry attachments, survey
# photos) — genuinely public, unlike every other bucket in this stack: a
# quote or enquiry photo has to be viewable as a plain <img src> from the
# office app without an auth dance, and there's nothing sensitive enough in
# a sofa/kitchen photo to warrant OAC + CloudFront's extra moving parts.
# Uploaded directly (aws s3 cp) rather than through a presigned-upload
# endpoint — there's no self-serve upload UI yet, so nothing generates
# presigned URLs to begin with.

resource "aws_s3_bucket" "photos" {
  bucket = "${var.project}-${var.environment}-photos"
}

resource "aws_s3_bucket_public_access_block" "photos" {
  bucket                  = aws_s3_bucket.photos.id
  block_public_acls       = true
  block_public_policy     = false
  ignore_public_acls      = true
  restrict_public_buckets = false
}

resource "aws_s3_bucket_server_side_encryption_configuration" "photos" {
  bucket = aws_s3_bucket.photos.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

data "aws_iam_policy_document" "photos_bucket_policy" {
  statement {
    sid       = "PublicReadGetObject"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.photos.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }
  }

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.photos.arn, "${aws_s3_bucket.photos.arn}/*"]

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

resource "aws_s3_bucket_policy" "photos" {
  bucket     = aws_s3_bucket.photos.id
  policy     = data.aws_iam_policy_document.photos_bucket_policy.json
  depends_on = [aws_s3_bucket_public_access_block.photos]
}
