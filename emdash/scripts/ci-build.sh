#!/usr/bin/env bash
# Workers Builds' build command for the EmDash site (root directory: emdash/).
#
# Workers Builds would install dependencies itself before this runs, but the
# gathering plugin is a private git dependency, so its automatic install
# can't fetch it. The build sets SKIP_DEPENDENCY_INSTALL=1 and installs here,
# after letting git clone that one repository with GATHERING_REPO_TOKEN (a
# build secret: a fine-grained GitHub token with read access to that repo
# only). Without the token the install fails on the clone, loudly.
#
# Organizers and contributors come from the build variables ORGANIZER_DIDS
# and CONTRIBUTOR_DIDS (see signin-allowlist.mjs); WORKERS_CI makes the build
# refuse to run without organizers.
set -euo pipefail

repo="https://github.com/Work-Right/emdash-plugin-gathering"
if [ -n "${GATHERING_REPO_TOKEN:-}" ]; then
	# Scoped to the one repo URL; the token is masked in build logs.
	git config --global "url.https://x-access-token:${GATHERING_REPO_TOKEN}@github.com/Work-Right/emdash-plugin-gathering.insteadOf" "$repo"
else
	echo "GATHERING_REPO_TOKEN is not set: the private gathering plugin can't be fetched." >&2
fi

pnpm install --frozen-lockfile

# The site imports ../src/lib, so Vite reads the root tsconfig.json, which
# extends SvelteKit's generated .svelte-kit/tsconfig.json. A fresh clone has
# no .svelte-kit/: install the root project and generate it.
(cd .. && pnpm install --frozen-lockfile && pnpm exec svelte-kit sync)

pnpm build
