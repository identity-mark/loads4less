// Loads4Less public site — enquiry notification Lambda.
//
// Separate from data-api (which writes the lead to Postgres) because that
// Lambda is VPC-attached with no internet access by design (see
// infra/terraform/database.tf) — SES is a public AWS API, so anything that
// sends email has to live outside the VPC. This Lambda touches no
// database at all; it's handed the submitted form data directly by the
// browser (a second fetch call right after the first succeeds — see
// public-site/script.js) rather than reading it back from Postgres.
//
// Two emails per enquiry: a confirmation to whoever submitted the form,
// and a heads-up to the office so a real person notices quickly — fast
// first contact is the single biggest lever on whether an enquiry turns
// into a booked job, so "someone eventually sees it in the Enquiries
// screen" isn't enough on its own.
//
// SES starts every new AWS account in sandbox mode: it will only send to
// verified addresses until production access is requested (an AWS Support
// case — see infra/terraform/README.md). Sending code here doesn't need
// to change once that's granted; only which addresses are reachable does.

import { SESClient, SendEmailCommand, SendRawEmailCommand } from "@aws-sdk/client-ses";

const ses = new SESClient({});
const { SES_FROM_EMAIL, OFFICE_NOTIFY_EMAIL, PUBLIC_SITE_URL, OFFICE_APP_URL, REPLY_DOMAIN } = process.env;

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

// SES generates the actual Message-ID header itself on every send, in
// this exact format — not documented as a stable contract in so many
// words, but consistent across both APIs below, and it's what lets a
// reply's In-Reply-To header be matched straight back to whichever send
// it's replying to. See data-api's findParentId.
function messageIdFrom(result) {
  return `<${result.MessageId}@${process.env.AWS_REGION}.amazonses.com>`;
}

async function sendEmail({ to, subject, body, replyTo, inReplyTo }) {
  // A reply from inside the app needs to actually thread in the client's
  // own inbox too, not just in our record of it — that means real
  // In-Reply-To/References headers on the wire, which the simple
  // SendEmail API has no way to set. SendRawEmail is the only one of the
  // two that accepts arbitrary headers, so replies build their own tiny
  // MIME message by hand instead; everything else keeps using the plain
  // API, since it's simpler and there's nothing to reference.
  if (inReplyTo) {
    const headers = [
      `From: ${SES_FROM_EMAIL}`,
      `To: ${to}`,
      replyTo ? `Reply-To: ${replyTo}` : null,
      `Subject: ${subject}`,
      `In-Reply-To: ${inReplyTo}`,
      `References: ${inReplyTo}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset=UTF-8`,
      `Content-Transfer-Encoding: 7bit`,
    ].filter((line) => line !== null);
    const raw = [...headers, "", body].join("\r\n");
    const result = await ses.send(new SendRawEmailCommand({ RawMessage: { Data: Buffer.from(raw, "utf8") } }));
    return { messageId: messageIdFrom(result) };
  }

  const result = await ses.send(
    new SendEmailCommand({
      Source: SES_FROM_EMAIL,
      Destination: { ToAddresses: [to] },
      ...(replyTo ? { ReplyToAddresses: [replyTo] } : {}),
      Message: {
        Subject: { Data: subject, Charset: "UTF-8" },
        Body: { Text: { Data: body, Charset: "UTF-8" } },
      },
    })
  );
  return { messageId: messageIdFrom(result) };
}

function confirmationEmail(data) {
  const name = data.firstName || "there";
  return {
    subject: "We've got your quote request — Loads4Less",
    body: [
      `Hi ${name},`,
      "",
      "Thanks for getting in touch with Loads4Less — we've received your quote request and a member of our team will be in contact within 24 hours to talk through your move.",
      "",
      "In the meantime, here's a quick summary of what you told us:",
      data.serviceType ? `Service: ${data.serviceType}` : null,
      data.movingDate ? `Approximate moving date: ${data.movingDate}` : null,
      data.pickupPostcode ? `Moving from: ${data.pickupPostcode}` : null,
      data.deliveryPostcode ? `Moving to: ${data.deliveryPostcode}` : null,
      "",
      "If anything above needs correcting, just reply to this email and let us know.",
      "",
      "Speak soon,",
      "The Loads4Less team",
      PUBLIC_SITE_URL || "",
    ]
      .filter((line) => line !== null)
      .join("\n"),
  };
}

function officeNotificationEmail(data) {
  const name = [data.firstName, data.surname].filter(Boolean).join(" ") || "(no name given)";
  return {
    subject: `New enquiry: ${name}${data.serviceType ? ` — ${data.serviceType}` : ""}`,
    body: [
      `New enquiry received via the public site.`,
      "",
      `Name: ${name}`,
      data.email ? `Email: ${data.email}` : null,
      data.phone ? `Phone: ${data.phone}` : null,
      data.serviceType ? `Service: ${data.serviceType}` : null,
      data.movingDate ? `Moving date: ${data.movingDate}` : null,
      data.pickupPostcode ? `From: ${data.pickupPostcode}` : null,
      data.deliveryPostcode ? `To: ${data.deliveryPostcode}` : null,
      data.notes ? `Notes: ${data.notes}` : null,
      "",
      `Review and process it in the office app: ${OFFICE_APP_URL || ""}`,
    ]
      .filter((line) => line !== null)
      .join("\n"),
  };
}

// The link itself (a client-portal URL with an invite token) is built by
// the office app, not here — this Lambda only ever sends whatever link
// it's handed, same as it never reads the DB. Keeps this function ignorant
// of which CloudFront distribution the portal happens to live on.
function portalInviteEmail(data) {
  const name = data.clientName || "there";
  return {
    subject: `Your quote is ready to review — ${data.jobTitle || "Loads4Less"}`,
    body: [
      `Hi ${name},`,
      "",
      "Your quote is ready. You can view it, remove anything you don't need (which reduces your total), and confirm your booking here:",
      "",
      data.portalUrl || "",
      "",
      "This link is personal to you and lets you set up your account with the email above — it doesn't expire for 14 days.",
      "",
      "Once you confirm, that's your booking locked in — if anything changes after that, just get in touch with the office and we'll sort it.",
      "",
      "Speak soon,",
      "The Loads4Less team",
    ]
      .filter((line) => line !== null)
      .join("\n"),
  };
}

export const handler = async (event) => {
  const routeKey = event.routeKey ?? `${event.requestContext?.http?.method ?? "GET"} ${event.rawPath ?? "/"}`;

  // Office-authenticated (unlike everything else in this file, which is
  // either public or machine-triggered) — a real member of staff composing
  // an email to a client from their record. The Reply-To is what makes the
  // round trip work: a client hitting "reply" in their own mail client
  // addresses it straight back to client+<id>@REPLY_DOMAIN, which the
  // separate inbound-email pipeline (infra/lambda/inbound-email) uses to
  // know which client_interactions row to file the reply under — this
  // Lambda has no DB access to look that client up itself.
  if (routeKey === "POST /clients/{clientId}/email/send") {
    const data = parseBody(event);
    const clientId = event.pathParameters?.clientId;
    if (!data.to || !data.subject || !data.body) {
      return json(400, { error: "to, subject and body are required" });
    }
    try {
      const replyTo = REPLY_DOMAIN && clientId ? `client+${clientId}@${REPLY_DOMAIN}` : undefined;
      const { messageId } = await sendEmail({ to: data.to, subject: data.subject, body: data.body, replyTo, inReplyTo: data.inReplyTo });
      return json(200, { sent: true, messageId });
    } catch (err) {
      console.error(err);
      return json(502, { error: "failed to send — " + (err.message || "unknown error") });
    }
  }

  if (routeKey === "POST /jobs/{jobId}/portal-invite/notify") {
    const data = parseBody(event);
    if (!data.email || !data.portalUrl) {
      return json(400, { error: "email and portalUrl are required" });
    }
    try {
      await sendEmail({ to: data.email, ...portalInviteEmail(data) });
      return json(200, { sent: true });
    } catch (err) {
      console.error(err);
      return json(200, { sent: false });
    }
  }

  if (routeKey !== "POST /public/enquiries/notify") {
    return json(404, { error: "no such route", routeKey });
  }

  const data = parseBody(event);

  // Same honeypot signal as data-api's createLead — a filled-in "company"
  // field means this almost certainly isn't a real enquiry, so skip
  // sending mail rather than notifying the office about a bot.
  if (data.company) {
    return json(200, { sent: false });
  }

  const results = await Promise.allSettled([
    data.email ? sendEmail({ to: data.email, ...confirmationEmail(data) }) : Promise.resolve(),
    OFFICE_NOTIFY_EMAIL ? sendEmail({ to: OFFICE_NOTIFY_EMAIL, ...officeNotificationEmail(data) }) : Promise.resolve(),
  ]);

  const failures = results.filter((r) => r.status === "rejected");
  if (failures.length) {
    // Still real information (e.g. SES sandbox rejecting an unverified
    // recipient) — logged for visibility, but this endpoint stays
    // best-effort from the caller's point of view (see script.js).
    for (const f of failures) console.error(f.reason);
  }

  return json(200, { sent: failures.length === 0 });
};
