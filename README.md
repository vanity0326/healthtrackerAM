# Toni's Health Planner — Version 16.2

Version 16.2 fixes the server-side shared-data save handler while retaining the Version 14 Apple Health Schema 6 import improvements.

## Version 16.2 changes
- Full-app responsive layout pass covering all six sections and shared components.
- Replaces the `setJSON()` write with `set()` using the already validated JSON string, so the function consumes the documented conditional-write result (`modified` and `etag`).
- Preserves first-save `onlyIfNew` behavior and ETag-based `onlyIfMatch` updates.
- Handles missing or malformed write results explicitly instead of throwing while reading `result.modified`.
- Returns the current shared state and ETag on a genuine concurrency conflict so the existing browser merge/retry flow remains intact.
- Catches storage exceptions at the function boundary, logs diagnostic details in Netlify, and returns a controlled 502 response rather than an unhandled invocation error.
- Uses strong consistency when reading the current record after a conflict.
- Keeps the existing local storage key, backup format, `/api/data` endpoint, Blobs store name, and Version 14 Apple Health import behavior.

## Data and compatibility
- Retains `daily-health-tracker-v1` local storage and the existing `daily-health-tracker` Netlify Blobs store with key `shared-state`.
- Does not clear browser storage, reset the Blobs store, or modify hosted data.
- The app remains compatible with the existing Version 14 data format.

## Deployment
Back up Health Planner data first. Deploy the complete package to the existing Netlify site, including `netlify/functions`; do not deploy only `public`. Keep the existing site, environment variables, and Blobs store. After deployment, verify `/api/data` GET, a save, a subsequent update, and cross-device synchronization.

## Local run
1. Install Node.js 22.13.0 or later.
2. Run `npm install`.
3. Run `npm run dev`.
4. Open the local address reported by Netlify CLI.

Cross-device sync requires the HTTPS Netlify deployment and configured Netlify Blobs service.
