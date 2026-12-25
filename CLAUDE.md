# Working on this repository

- One interface (`apps/ui`) is built twice: `--mode web` for the website, `--mode windows` for the
  Tauri app in `apps/windows`. Shared logic without a user interface is in `packages/core`.
- Ask `can("scan")` and the like, never which platform is running. Leave Windows-only features out of
  the website entirely.
- Read `docs/DATA_FORMAT.md` before touching stored data. Parse everything read from the database
  with the schemas in `packages/core/src/format.ts`.
- Write to `files/` or `titles/` and to the compact index in one batch.
- The free Firebase limits are 50,000 reads and 20,000 writes a day. Do not load a whole collection.
- Never rename, move or change video files.
- This repository is public: no personal addresses, titles from the real library, or keys. Tests use
  `example.com` addresses.
- Each change updates `ROADMAP.md`, and the release notes when a person would notice it. Versions are
  in `versions.json` only; see `docs/RELEASING.md`.
- Each bug fix comes with a test that fails without the fix. Check that by running it without the fix.
- Before pushing: `npm run check && npm test`. `docs/SETUP.md` has the emulator and Windows tests.
