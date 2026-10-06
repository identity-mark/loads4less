// Real in-person survey capture: the owner photographs a room in front of
// the customer, this Lambda uploads those photos to the same public photos
// bucket the rest of the app already uses (infra/terraform/photos.tf) and
// asks a Bedrock vision model to itemise what it sees, returning suggested
// inventory rows for the office to review and adjust — nothing here writes
// to job_inventory_items directly. That stays the office app's own job via
// the existing POST /jobs/{jobId}/inventory route (data-api), the same one
// every other inventory-adding path already uses, so an AI-detected item
// and a hand-typed one are indistinguishable once accepted.

import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import crypto from "node:crypto";

// API Gateway HTTP APIs have a fixed, non-configurable 30s integration
// timeout — there's no way to extend that, so a hung Bedrock call has to
// fail on its own terms well before then, or the caller just gets an
// opaque 504 instead of the graceful {photoUrls, items:[], error} this
// Lambda is otherwise built to always return.
const bedrock = new BedrockRuntimeClient({
  requestHandler: new NodeHttpHandler({ requestTimeout: 25_000 }),
});
const s3 = new S3Client({});
const { PHOTOS_BUCKET, PHOTOS_BUCKET_URL, BEDROCK_MODEL_ID } = process.env;

const PACKING_CATEGORIES = new Set(["none", "self_packed", "fragile"]);
const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
// Well under API Gateway HTTP API's fixed (non-configurable) 10MB request
// body limit, leaving headroom for base64's ~33% inflation plus JSON
// overhead across up to MAX_PHOTOS photos — the client resizes images
// before upload, so a real request should land far below this anyway;
// this is a sanity ceiling, not the expected case.
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

// Anchors, not a lookup table — the model is told to adjust up/down from
// these for whatever it actually sees, the same way a human surveyor uses
// "about sofa-sized" as a mental ruler rather than measuring everything.
const SYSTEM_PROMPT = `You are helping a UK removals-company surveyor itemise a room from one or more photos taken during an in-home survey, so the office can build an accurate moving quote.

You may be given several photos of the SAME room taken from different angles — cross-reference them and report each physical item only ONCE, even if it's visible in more than one photo. Use the extra angles to see things a single photo might miss or to judge size/condition more accurately, not to double-count.

Identify every distinct piece of furniture, appliance, and other moveable item large enough to matter for a removals quote. Ignore small loose clutter, food, individual books or papers, and anything fixed to the building (built-in units, light fittings, a wood burner, a fitted kitchen).

For each item, estimate typical UK residential-removals cubic footage for ONE unit, using these as anchors and adjusting for what you actually see (visibly bigger or smaller than typical):
- 3-seat sofa ~55 cu ft, 2-seat sofa ~40 cu ft, armchair ~20 cu ft
- Double bed + mattress ~45 cu ft, single bed + mattress ~30 cu ft
- Wardrobe ~30 cu ft, chest of drawers ~20 cu ft
- Dining table + 6 chairs ~48 cu ft, coffee table ~12 cu ft, TV unit ~18 cu ft
- Fridge freezer ~30 cu ft, washing machine ~18 cu ft
- Box (small) ~2 cu ft, box (medium) ~3 cu ft, box (large) ~4.5 cu ft

Assign a packing_category to each: "fragile" for anything glass, mirrored, or a screen (TVs, monitors, mirrors, framed pictures); "self_packed" for anything that reads as a box or bag the client would pack themselves; "none" for everything else moved as-is.

Group identical items together with a qty rather than listing them one row each. If you're not fully sure what something is, give your best-guess name and a reasonable estimate anyway — a person reviews everything you report before it reaches a quote, so an imperfect guess is far more useful than skipping it.

Each photo you're given is numbered starting from 0, in the order provided. For every item, set photo_indices to the 0-based index (or indices, if it's visible in more than one photo) of every photo that actually shows it — this lets the office see which photo(s) back up which item, so be accurate rather than guessing broadly; if you're only confident about one photo, report just that one.

Call report_inventory with what you find.`;

// Converse API requires tools/toolChoice nested under toolConfig — NOT as
// top-level ConverseCommand fields. Spreading them at the top level (as
// this used to) is silently accepted by the SDK's marshaling with no
// error, but the model never actually receives a tool definition at all,
// so it just answers in free text instead of being forced into a
// structured call. Confirmed live: the very first successful (non-error)
// Bedrock invocation after months of account-level blockers came back as
// a nicely-formatted markdown table instead of a report_inventory call,
// with stopReason "end_turn" rather than "tool_use" — this fixes that.
const TOOL_CONFIG = {
  toolConfig: {
    tools: [
      {
        toolSpec: {
          name: "report_inventory",
          description: "Report the moveable items detected across the room photo(s).",
          inputSchema: {
            json: {
              type: "object",
              properties: {
                items: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      name: { type: "string" },
                      qty: { type: "integer", minimum: 1 },
                      cuft: { type: "number", minimum: 0 },
                      packing_category: { type: "string", enum: ["none", "self_packed", "fragile"] },
                      photo_indices: {
                        type: "array",
                        description: "0-based indices of the submitted photos that show this item.",
                        items: { type: "integer", minimum: 0 },
                      },
                    },
                    required: ["name", "qty", "cuft", "packing_category", "photo_indices"],
                  },
                },
              },
              required: ["items"],
            },
          },
        },
      },
    ],
    toolChoice: { tool: { name: "report_inventory" } },
  },
};

async function analyzeRoomPhotos(room, images) {
  const result = await bedrock.send(
    new ConverseCommand({
      modelId: BEDROCK_MODEL_ID,
      system: [{ text: SYSTEM_PROMPT }],
      messages: [
        {
          role: "user",
          content: [
            ...images.map((img) => ({ image: { format: img.format, source: { bytes: img.bytes } } })),
            {
              text:
                images.length > 1
                  ? `Room: ${room || "unlabelled room"}. These ${images.length} photos show the same room from different angles. Itemise everything moveable you can see across all of them, counting each physical item once.`
                  : `Room: ${room || "unlabelled room"}. Itemise everything moveable you can see.`,
            },
          ],
        },
      ],
      ...TOOL_CONFIG,
      inferenceConfig: { maxTokens: 2000, temperature: 0.2 },
    })
  );

  const toolUse = result.output?.message?.content?.find((c) => c.toolUse)?.toolUse;
  const rawItems = toolUse?.input?.items || [];
  return rawItems
    .filter((i) => i && i.name)
    .map((i) => ({
      name: String(i.name).slice(0, 200),
      qty: Number.isFinite(i.qty) && i.qty > 0 ? Math.round(i.qty) : 1,
      cuft: Number.isFinite(i.cuft) && i.cuft >= 0 ? i.cuft : 0,
      packing_category: PACKING_CATEGORIES.has(i.packing_category) ? i.packing_category : "none",
      // Clamped to the actual number of submitted photos and de-duped —
      // the model is well-behaved here in practice, but an out-of-range
      // or repeated index should never be able to reach the frontend.
      photoIndices: [
        ...new Set(
          (Array.isArray(i.photo_indices) ? i.photo_indices : [])
            .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < images.length)
        ),
      ].sort((a, b) => a - b),
    }));
}

export const handler = async (event) => {
  const routeKey = event.routeKey ?? `${event.requestContext?.http?.method ?? "GET"} ${event.rawPath ?? "/"}`;
  if (routeKey !== "POST /jobs/{jobId}/survey-photos/analyze") {
    return json(404, { error: "no such route", routeKey });
  }

  const jobId = event.pathParameters?.jobId;
  const body = parseBody(event);
  const room = (body.room || "").trim().slice(0, 100);
  const photosInput = Array.isArray(body.photos) ? body.photos : [];

  if (!jobId || photosInput.length === 0) {
    return json(400, { error: "room and at least one photo are required" });
  }
  if (photosInput.length > MAX_PHOTOS) {
    return json(400, { error: `at most ${MAX_PHOTOS} photos per scan` });
  }

  const decoded = [];
  for (const p of photosInput) {
    let bytes;
    try {
      bytes = Buffer.from(p.photoBase64, "base64");
    } catch {
      return json(400, { error: "a photo's base64 was invalid" });
    }
    if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) {
      return json(400, { error: "each photo must be non-empty and under 5MB" });
    }
    const contentType = p.contentType || "image/jpeg";
    decoded.push({ bytes, contentType, format: contentType.split("/")[1] || "jpeg" });
  }
  const totalBytes = decoded.reduce((sum, d) => sum + d.bytes.length, 0);
  if (totalBytes > MAX_TOTAL_BYTES) {
    return json(400, { error: "combined photo size is too large — try fewer photos" });
  }

  // Uploaded first, deliberately ahead of the Bedrock call — the photos
  // themselves are real survey evidence worth keeping even if the AI
  // analysis that follows comes back thin, wrong, or fails outright.
  let photoUrls;
  try {
    const keys = decoded.map((d) => `jobs/${jobId}/${Date.now()}-${crypto.randomUUID()}.${d.format}`);
    await Promise.all(
      decoded.map((d, i) =>
        s3.send(new PutObjectCommand({ Bucket: PHOTOS_BUCKET, Key: keys[i], Body: d.bytes, ContentType: d.contentType }))
      )
    );
    photoUrls = keys.map((k) => `${PHOTOS_BUCKET_URL}/${k}`);
  } catch (err) {
    console.error("S3 upload failed", err);
    return json(502, { error: "failed to store photos — " + (err.message || "unknown error") });
  }

  try {
    const items = await analyzeRoomPhotos(room, decoded);
    return json(200, { photoUrls, items });
  } catch (err) {
    console.error("Bedrock analysis failed", err);
    // The photos made it to S3 either way — the frontend still gets usable
    // photoUrls to attach, just with an empty item list and the error
    // surfaced so the office knows to add items by hand instead.
    return json(200, { photoUrls, items: [], error: "AI analysis failed — " + (err.message || "unknown error") });
  }
};
