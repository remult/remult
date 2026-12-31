# Remult

## Before completing a change

Run these and fix what they report, before saying the work is done or opening a PR:

1. `npm run build` - builds `dist/remult` and regenerates `misc/public-api.md`. Commit `misc/public-api.md` if it changed.
2. `npm run build-tests` - type-checks all the specs. Vitest does not type-check, so passing tests are not enough.
3. `npx vitest run <the specs you touched>` - and the full suite (`npm run test:ci`) for changes in `projects/core`.

`build-tests` needs the test servers installed (`npm run test-servers:setup-all`), otherwise it reports missing modules under `projects/test-servers/*/node_modules` - those errors are not yours, any other error is.

CI (`.circleci/config.yml`) runs the same steps: `build`, `build-tests`, `test:ci`, plus the browser specs (`npm run test:browser:ci`).
