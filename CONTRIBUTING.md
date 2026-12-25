# Contributing & Branching

PocketLog is developed through short-lived feature branches and pull requests.
`main` is always release-ready; `dev` is the integration/staging channel for
testing changes before they reach production.

## Branch Model

| Branch | Purpose | Protected |
|---|---|---|
| `main` | production-stable; a release is cut by pushing a `vX.Y.Z` tag (`:latest` + `:X.Y.Z`) | yes |
| `dev` | integration/staging; every push builds the `:dev` image | yes |
| `feature/*` | short-lived work on a single topic; deleted after merge | – |

"Automatically delete head branches" in the repo stays **enabled** — it cleans up
merged `feature/*` branches. Protected branches (`dev`, `main`) are never deleted
by this setting.

## Workflow

```
feature/xyz ──PR──▶ dev ──(:dev-image)──▶ test on staging ──PR──▶ main ──tag vX.Y.Z──▶ Release
```

1. **Branch** from `dev`: `git switch dev && git pull && git switch -c feature/xyz`
2. **Open a PR against `dev`**. CI (`tests`) must be green; enable "Auto-merge" so
   GitHub merges the **final, green** state automatically (no manual merge of an
   unfinished/red head).
3. The push to `dev` builds and publishes **`:dev`** on GHCR. Verify with the staging
   instance (pinned to `:dev`).
4. When `dev` is good: **PR `dev → main`** and merge it. Merging to `main` does
   **not** publish anything on its own — `main` only holds the release-ready state.
5. **Cut the release** by pushing a version tag:
   `git tag vX.Y.Z && git push origin vX.Y.Z`. The tag is the sole trigger for
   `build.yml` → green `tests` gate → `:latest` + `:X.Y.Z` images (GHCR + Docker
   Hub) + a GitHub release with generated notes. The version comes entirely from
   the tag — there is no VERSION file and no auto-bump — so pick it by semver:
   patch for fixes, minor for new features (e.g. `v0.7.3` → `v0.8.0`).
6. **Production** pulls the new `:X.Y.Z` tag deliberately, not `:latest`.

## CI

`.github/workflows/test.yml` runs on every PR (and as a gate before every
image build):

- **test-sqlite** — full pytest suite including migrations (SQLite).
- **migrations-mariadb** — `alembic upgrade head` against a real MariaDB
  (dialect-specific code paths).
- **smoke** — build the image, boot it as an Unraid user (PUID/PGID 99:100),
  health check + DB ownership, then **Playwright UI smoke**: setup/login,
  core views render, **no visible raw i18n keys** (`namespace.key`).

A red run blocks both merge **and** image publication.

## Security rebuilds

The latest release image is rebuilt in place when its base image is refreshed or Debian
security updates are pending. How this works and how to start a rebuild by hand is described
in [`ci-workflows`](https://github.com/anym001/ci-workflows#what-a-rebuild-does). The build workflow here is `build.yml`; changes to the workflows
take effect from `main`, i.e. after the next release PR.
