import { getStore } from "@netlify/blobs";

export const config = { path: "/api/data" };

const STORE_NAME = "daily-health-tracker";
const STATE_KEY = "shared-state";
const MAX_BODY_BYTES = 2_000_000;

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders
    }
  });
}

function isValidState(value) {
  return value && typeof value === "object" && value.schemaVersion === 1 &&
    value.logs && typeof value.logs === "object" &&
    value.weighIns && typeof value.weighIns === "object" &&
    Array.isArray(value.measurements) &&
    value.settings && typeof value.settings === "object" &&
    Array.isArray(value.settings.targets) &&
    value.settings.dailyOverrides && typeof value.settings.dailyOverrides === "object";
}

// Exported separately so the save contract can be regression-tested without
// connecting to the production Netlify Blobs store.
export async function handleRequest(request, store) {
  if (request.method === "GET") {
    const entry = await store.getWithMetadata(STATE_KEY, { type: "json", consistency: "strong" });
    if (!entry) return json({ state: null, etag: null });
    return json({ state: entry.data, etag: entry.etag, updatedAt: entry.metadata?.updatedAt || null });
  }

  if (request.method !== "PUT") return json({ error: "Method not allowed." }, 405, { Allow: "GET, PUT" });

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_BODY_BYTES) return json({ error: "Tracker data is too large." }, 413);

  let body;
  try { body = await request.json(); }
  catch { return json({ error: "Invalid JSON." }, 400); }
  if (!isValidState(body?.state)) return json({ error: "Invalid tracker data." }, 400);

  const serialized = JSON.stringify(body.state);
  if (new TextEncoder().encode(serialized).byteLength > MAX_BODY_BYTES) {
    return json({ error: "Tracker data is too large." }, 413);
  }

  const expectedETag = request.headers.get("if-match");
  const options = expectedETag ? { onlyIfMatch: expectedETag } : { onlyIfNew: true };
  const updatedAt = new Date().toISOString();

  // Use set() with the already-validated JSON string. This uses the documented
  // conditional-write result ({ modified, etag }) rather than relying on the
  // setJSON convenience method's return value in the deployed SDK/runtime.
  const result = await store.set(STATE_KEY, serialized, {
    ...options,
    metadata: { updatedAt }
  });

  // Never treat an absent/malformed SDK result as a successful save. This also
  // prevents the previous TypeError when result was undefined.
  if (!result || typeof result.modified !== "boolean") {
    return json({ error: "The storage service did not confirm whether the save completed. Please retry after checking sync status." }, 502);
  }

  if (!result.modified) {
    const current = await store.getWithMetadata(STATE_KEY, { type: "json", consistency: "strong" });
    return json({
      error: "A newer copy was saved on another device.",
      state: current?.data || null,
      etag: current?.etag || null
    }, 409);
  }

  if (!result.etag) {
    return json({ error: "The storage service saved the data but did not return a version token. Please refresh before editing again." }, 502);
  }

  return json({ ok: true, etag: result.etag, updatedAt });
}

export default async function (request) {
  try {
    const store = getStore(STORE_NAME);
    return await handleRequest(request, store);
  } catch (error) {
    // Keep the detailed exception in Netlify function logs, but return a safe,
    // actionable response to the browser instead of an unhandled invocation error.
    console.error("Health Planner data function failed:", error);
    return json({ error: "The shared storage service could not complete the request. Your local copy has not been confirmed as synced." }, 502);
  }
}
