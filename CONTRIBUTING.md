# Contributing

Thanks for helping. Bug reports, fixes and new map looks are all welcome.

## Set up

```bash
npm install
npm run dev        # http://localhost:5173
```

Node 24 or later (see `.nvmrc`).

## Before you open a pull request

```bash
npm run typecheck
npm test
npm run build
```

If you touched the editor, the map or the exporter, also run the browser checks against a served build. They need Chrome, and `ffprobe` if you want the export check to decode the saved video:

```bash
npm run build && npm run preview &     # wait for "Local: http://localhost:4173/" before going on
node scripts/e2e-check.mjs
node scripts/export-check.mjs "http://localhost:4173/?preset=terrain" /tmp/export-test
NO_WEBCODECS=1 node scripts/export-check.mjs "http://localhost:4173/?preset=terrain" /tmp/export-fallback
node scripts/export-failure-check.mjs
```

The second export run hides the video encoder so the real-time recording fallback is exercised too.

## Ground rules

- `src/engine` stays pure TypeScript: no DOM, no React, no MapLibre. A test fails if it imports them.
- A bug fix comes with a test that fails without it.
- Only map and data sources that work without an API key, and whose terms allow this use. Add the credit to `src/render/mapStyles.ts` and the README table.
- One change per pull request, with a title that says what it does.

## Reporting a bug

Say which browser and device, what you did, what you expected and what happened. For export problems, add the resolution, frame rate and length.
