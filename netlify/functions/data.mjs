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

  // Netlify documents set() as returning { modified, etag }, but a deployed
  // runtime/SDK can resolve the call without that result. Do not infer failure
  // or success from the return value alone: verify the persisted value using a
  // strongly consistent read before deciding what to tell the browser.
  const result = await store.set(STATE_KEY, serialized, {
    ...options,
    metadata: { updatedAt }
  });

  if (result && typeof result.modified === "boolean" && result.modified === false) {
    const current = await store.getWithMetadata(STATE_KEY, { type: "json", consistency: "strong" });
    if (current && JSON.stringify(current.data) === serialized && current.etag) {
      return json({ ok: true, etag: current.etag, updatedAt: current.metadata?.updatedAt || updatedAt, verified: true });
    }
    return json({
      error: "A newer copy was saved on another device.",
      state: current?.data || null,
      etag: current?.etag || null
    }, 409);
  }

  if (result && result.modified === true && result.etag) {
    return json({ ok: true, etag: result.etag, updatedAt });
  }

  // Ambiguous SDK result (including undefined) or a missing ETag: confirm the
  // actual stored content. This handles a completed write whose acknowledgement
  // was lost, without ever claiming sync based only on a successful Promise.
  const verified = await store.getWithMetadata(STATE_KEY, { type: "json", consistency: "strong" });
  if (verified && JSON.stringify(verified.data) === serialized && verified.etag) {
    return json({ ok: true, etag: verified.etag, updatedAt: verified.metadata?.updatedAt || updatedAt, verified: true });
  }

  if (verified) {
    return json({
      error: "A newer copy was saved on another device.",
      state: verified.data || null,
      etag: verified.etag || null
    }, 409);
  }

  return json({ error: "The storage service did not confirm whether the save completed. Please retry after checking sync status." }, 502);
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
