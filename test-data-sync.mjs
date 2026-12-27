import assert from 'node:assert/strict';
import { handleRequest } from './netlify/functions/data.mjs';

const validState = {
  schemaVersion: 1,
  logs: {},
  weighIns: {},
  measurements: [],
  settings: { targets: [], dailyOverrides: {} }
};

function request(method, body, headers = {}) {
  return new Request('https://example.test/api/data', {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function responseStore({ writeResult = { modified: true, etag: '"etag-2"' }, current = null, writeError = null } = {}) {
  const calls = [];
  return {
    calls,
    async getWithMetadata(key, options) {
      calls.push(['getWithMetadata', key, options]);
      return typeof current === 'function' ? current() : current;
    },
    async set(key, value, options) {
      calls.push(['set', key, value, options]);
      if (writeError) throw writeError;
      return writeResult;
    }
  };
}

// First save: uses conditional create and returns confirmed ETag.
{
  const store = responseStore();
  const res = await handleRequest(request('PUT', { state: validState }), store);
  const payload = await res.json();
  assert.equal(res.status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.etag, '"etag-2"');
  assert.equal(store.calls[0][3].onlyIfNew, true);
  assert.equal(store.calls[0][2], JSON.stringify(validState));
}

// Update: preserves ETag-based conditional write.
{
  const store = responseStore();
  const res = await handleRequest(request('PUT', { state: validState }, { 'if-match': '"etag-1"' }), store);
  assert.equal(res.status, 200);
  assert.equal(store.calls[0][3].onlyIfMatch, '"etag-1"');
}

// Concurrent update: returns current server state and ETag for merge/retry.
{
  const newerState = { ...validState, logs: { '2026-12-27': { note: 'newer device' } } };
  const current = { data: newerState, etag: '"newer"', metadata: { updatedAt: 'now' } };
  const store = responseStore({ writeResult: { modified: false }, current });
  const res = await handleRequest(request('PUT', { state: validState }, { 'if-match': '"stale"' }), store);
  const payload = await res.json();
  assert.equal(res.status, 409);
  assert.equal(payload.etag, '"newer"');
  assert.deepEqual(payload.state, newerState);
}

// Ambiguous SDK acknowledgement: if the write actually persisted, a strong
// read-back verifies it and supplies the ETag instead of reporting a false 502.
{
  const persisted = { data: validState, etag: '"verified-etag"', metadata: { updatedAt: 'verified-time' } };
  const store = responseStore({ current: persisted });
  store.set = async () => undefined;
  const res = await handleRequest(request('PUT', { state: validState }), store);
  const payload = await res.json();
  assert.equal(res.status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.verified, true);
  assert.equal(payload.etag, '"verified-etag"');
  assert.equal(store.calls.filter(call => call[0] === 'getWithMetadata').length, 1);
}

// Undefined acknowledgement without a matching persisted value is never
// reported as success; a different stored version is returned as a conflict.
{
  const newerState = { ...validState, logs: { '2026-12-27': { note: 'newer device' } } };
  const store = responseStore({ current: { data: newerState, etag: '"newer-etag"' } });
  store.set = async () => undefined;
  const res = await handleRequest(request('PUT', { state: validState }), store);
  const payload = await res.json();
  assert.equal(res.status, 409);
  assert.deepEqual(payload.state, newerState);
  assert.equal(payload.etag, '"newer-etag"');
}

// Undefined acknowledgement and no stored object remains an explicit 502.
{
  const store = responseStore({ current: null });
  store.set = async () => undefined;
  const res = await handleRequest(request('PUT', { state: validState }), store);
  const payload = await res.json();
  assert.equal(res.status, 502);
  assert.match(payload.error, /did not confirm/i);
}

// Storage exception is surfaced as a rejected handler call for the outer Netlify wrapper to catch.
{
  const store = responseStore({ writeError: new Error('storage unavailable') });
  await assert.rejects(() => handleRequest(request('PUT', { state: validState }), store), /storage unavailable/);
}

// Validation remains intact.
{
  const store = responseStore();
  const res = await handleRequest(request('PUT', { state: { schemaVersion: 1 } }), store);
  assert.equal(res.status, 400);
  assert.equal(store.calls.length, 0);
}

console.log('Version 16.2 data-sync regression tests passed.');
