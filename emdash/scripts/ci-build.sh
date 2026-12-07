#!/usr/bin/env bash
# Workers Builds' build command for the EmDash site (root directory: emdash/).
#
# The build sets SKIP_DEPENDENCY_INSTALL=1 and installs here, because the
# root project needs installing too (below).
#
# Organizers and contributors come from the build variables ORGANIZER_DIDS
# and CONTRIBUTOR_DIDS (see signin-allowlist.mjs); WORKERS_CI makes the build
# refuse to run without organizers.
set -euo pipefail

pnpm install --frozen-lockfile

# The site imports ../src/lib, so Vite reads the root tsconfig.json, which
# extends SvelteKit's generated .svelte-kit/tsconfig.json. A fresh clone has
# no .svelte-kit/: install the root project and generate it.
(cd .. && pnpm install --frozen-lockfile && pnpm exec svelte-kit sync)

pnpm build
