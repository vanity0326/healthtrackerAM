# TONI'S TOTAL TRANSFORMATION TRACKER — Version 9.0

Version 9.0 builds on the Version 8 tracker. It preserves the Daily Log and separate Hydration tab, historical records, existing weekly metrics, backup/restore, and Netlify Blobs cross-device synchronization.

## Version 9 changes

- Review opens to the current Monday–Sunday calendar week on each new app session. During a session, the user can still navigate to earlier/later weeks and choose other review periods.
- A calendar day is green only when all four core Daily Log metrics have saved entries: Food, Exercise, Move, and Steps. Explicitly saved zero values count. An explicit no-workout/rest-day entry counts as Exercise = 0. Hydration, notes, weigh-ins, and measurements alone do not count.
- The global sync indicator distinguishes a genuine unsynced local change from a temporary failed connection check after a previous successful sync. When there are no pending local changes and a prior successful sync is known, a failed check displays “Last synced across devices · connection retrying” instead of incorrectly implying the saved data is not synced. If local changes remain pending, “Saved here · sync unavailable” remains appropriate. The latest sync error is available as the header status tooltip.

## Preserved functionality

- Daily Log with previous-day default and date selection.
- Separate Hydration tab and independent fluid date.
- Water, diet soda, regular soda, tea, juice, and other beverage categories.
- Food, Move, Exercise sessions, Steps, weekly progress, Review, Weight, Measures, Notes, backup/restore, and reminders.
- Existing schema version 1 and historical data structures; no destructive migration is introduced.
- Netlify Function `/api/data` with Netlify Blobs shared state and conditional ETag writes.

## Deployment

Deploy the complete package to the existing Netlify site. Keep the publish directory set to `public` and the functions directory set to `netlify/functions` as configured in `netlify.toml`. Do not deploy only the `public` folder: the `/api/data` function is required for cross-device sync. Netlify Blobs must be available to the deployed function.

This package does not deploy itself and does not modify hosted records. Back up the existing tracker data before deployment. After deployment, verify that `/api/data` responds, that a test entry saved on one device appears on the other, and that the global sync indicator reports the actual sync state.

## Run locally

1. Install Node.js 22.13.0 or later.
2. Run `npm install`.
3. Run `npm run dev`.
4. Open the local address shown by Netlify CLI.

Cross-device sync requires the HTTPS Netlify deployment and the configured Netlify Blobs service.
