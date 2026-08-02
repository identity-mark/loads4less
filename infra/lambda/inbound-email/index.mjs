// Loads4Less — inbound email capture.
//
// Lives in eu-west-1, not eu-west-2 like everything else in this repo,
// because SES email *receiving* (as opposed to sending, which this whole
// app already does from eu-west-2) is only available in a handful of AWS
// regions and eu-west-2 (London) isn't one of them — see
// infra/terraform/email_receiving.tf for the full explanation.
//
// Flow: a client replies to an email whose Reply-To was set (by
// notify-api) to client+<clientId>@REPLY_DOMAIN. SES receives it, an
// isolated subdomain's MX record points here, and drops the raw MIME
// message in S3 — that S3 write is what triggers this Lambda. From there
// it's just: parse the MIME, pull the clientId back out of the address the
// client's reply was addressed to, and hand it to data-api's
// /internal/inbound-email route (a normal HTTPS call across regions —
// nothing exotic, this Lambda isn't in a VPC and has normal internet
// access, same as notify-api).

import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { simpleParser } from "mailparser";

const s3 = new S3Client({});
const { API_BASE_URL, INTERNAL_EMAIL_SECRET, REPLY_DOMAIN } = process.env;

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

// The client's reply lands with our Reply-To address in its own To (or
// occasionally Cc) header — mail clients do this automatically, which is
// what makes plus-addressing work as an identifier without SES itself
// needing to tell us which recipient matched its receipt rule.
function extractClientId(parsed) {
  const candidates = [
    ...(parsed.to?.value || []),
    ...(parsed.cc?.value || []),
  ];
  const domain = (REPLY_DOMAIN || "").toLowerCase();
  for (const { address } of candidates) {
    if (!address) continue;
    const [local, addrDomain] = address.toLowerCase().split("@");
    if (addrDomain !== domain) continue;
    const m = local.match(/^client\+(.+)$/);
    if (m) return m[1];
  }
  return null;
}

// In-Reply-To is the direct parent and what almost every mail client
// sets on a reply; References is the fuller ancestor chain some clients
// also include, whose *last* entry is that same direct parent — used
// here only as a fallback for the (rare) client that populates one but
// not the other.
function extractInReplyTo(parsed) {
  if (parsed.inReplyTo) return parsed.inReplyTo.trim();
  const refs = parsed.references;
  if (!refs) return null;
  const list = Array.isArray(refs) ? refs : String(refs).split(/\s+/).filter(Boolean);
  return list.length ? list[list.length - 1].trim() : null;
}

export const handler = async (event) => {
  for (const record of event.Records || []) {
    const bucket = record.s3.bucket.name;
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, " "));

    try {
      const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      const raw = await streamToBuffer(obj.Body);
      const parsed = await simpleParser(raw);

      const clientId = extractClientId(parsed);
      if (!clientId) {
        console.error("no client id found in recipients — dropping", { key, to: parsed.to?.text, cc: parsed.cc?.text });
        continue;
      }

      const text = (parsed.text || "").trim().slice(0, 2000);

      const res = await fetch(`${API_BASE_URL}/internal/inbound-email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-internal-secret": INTERNAL_EMAIL_SECRET,
        },
        body: JSON.stringify({
          clientId,
          subject: parsed.subject || "(no subject)",
          text,
          fromAddress: parsed.from?.value?.[0]?.address || "unknown",
          receivedAt: parsed.date ? parsed.date.toISOString() : null,
          messageId: parsed.messageId || null,
          inReplyTo: extractInReplyTo(parsed),
        }),
      });

      if (!res.ok) {
        console.error("data-api rejected inbound email", res.status, await res.text().catch(() => ""));
      }
    } catch (err) {
      // Best-effort per message — one malformed email shouldn't block
      // others in the same batch (S3 event notifications can carry more
      // than one record).
      console.error("failed to process inbound email", key, err);
    }
  }

  return { processed: (event.Records || []).length };
};
