---
name: publish-release
description: Release this Buzz plugin — preflight checks, versioning, tagging and verification — without publishing on the agent's own initiative. Use when asked to cut, prepare or verify a GitHub Linkify release, or when the plugin is ready to be listed in the Buzz Community Marketplace.
---

# Release GitHub Linkify

The plugin is `manifest.json` plus the committed `plugin.js`. Buzz runs the
built file, so a release is a git commit of those two files plus a tag. There is
no build step and no package publish.

**Commits and pushes are routine and do not need a request.** Tagging,
signing and opening a Community Marketplace listing do. Stop and report after
each gate.

## 0. Read the current contract

Upstream can change between releases. Confirm these before relying on this
skill:

- `https://github.com/block/buzz-app/blob/main/docs/plugin-authoring-guide.md`
- `https://github.com/block/buzz-plugins/blob/main/PUBLISHING.md`
- `https://github.com/block/buzz-plugins/blob/main/SPEC.md`

This plugin needs a settings card and inline text renderers, and a release
requires both working on the target host. Do not rely on the author guide
alone to prove the host has them: the guide documents less than the host
implements. Verify against the actual host contract instead —
`src/features/conversation/service.tsx` in `block/buzz-app` (the
`Conversation` type declares `registerInline` for the `inline` contribution
reader; the settings service provides `settingsCards`) and the bundled
plugins under `src/bundled/` (e.g. `emoji`), which register against the same
surfaces this plugin uses. `settingsCards` is a hard requirement: the plugin
injects it and `apply` registers the card unconditionally, so a host without
it fails the plugin outright. `registerInline` is feature-detected — a host
without it still loads the settings card, but references stay plain, so the
main feature does nothing. A release needs working settings and
linkification; missing either one blocks it.

## 1. Preflight

From the repository root:

```sh
node --check plugin.js
node --test test/
```

Both must exit 0. Then confirm the manifest still loads:

```sh
node -e 'const m=require("./manifest.json");if(m.apiVersion!==1)throw new Error("apiVersion must be 1");if(!/^[a-z][a-z0-9.-]{0,79}$/.test(m.id))throw new Error("bad id");console.log(m.id,m.name)'
```

Check by hand, because nothing automated can:

- `plugin.js` has no `import`/`require`, no `eval`, no `new Function`, and no
  runtime dependency.
- No token, private hostname, private repository or machine path in either file.
- Every repository the plugin links is one the user typed in Settings; the
  source hardcodes none.

Optional, when the `block/buzz-plugins` checkout is available locally or cloned
to a temp dir (it needs Node 24 and pnpm):

```sh
cd /path/to/buzz-plugins && pnpm install && pnpm run check-plugin /path/to/buzz-github-linkify
```

Fix every `FAIL`. `review` lines mean a maintainer must clear the version; this
plugin declares no `host` grants, so it should audit `low` with no flags.

## 2. Versioning

The manifest has no `version` field and Buzz reads none: identity is the
manifest `id`, and a change is a new install revision. The Marketplace pins a
commit, so the release version is the git tag.

1. Choose the next tag: `vMAJOR.MINOR.PATCH` in this repository, starting at
   `v0.1.0` while the Buzz plugin API is a preview.
2. If the release uses a host capability older Buzz lacks, set
   `"minBuzzVersion": "MAJOR.MINOR.PATCH"` in `manifest.json`. Inline text
   renderers exist only on hosts whose conversation contract has
   `registerInline`; this plugin feature-detects and degrades instead, so only
   add `minBuzzVersion` when the release truly cannot run without the feature.
3. Update `README.md` if install steps, settings or limitations changed.
4. Re-run preflight after any edit.

## 3. Release commit and tag

Only tagging needs an explicit request. The release commit itself follows the
repository's granular commit and push rule:

```sh
git status                                   # expect only intended files
git add manifest.json plugin.js README.md    # never `git add .`
git commit -m "Release vX.Y.Z"
git tag -a vX.Y.Z -m "GitHub Linkify vX.Y.Z"
```

Do not amend a published tag. A rollback is a new tag.

## 4. Verify the pushed artifact

After pushing, check what Buzz and the Marketplace will read:

```sh
git push origin main --follow-tags
git ls-remote --tags origin vX.Y.Z                           # tag resolves
git show vX.Y.Z:plugin.js | shasum -a 256                    # artifact digest
git status                                                   # up to date with origin
```

For a Marketplace listing, the crawl reads these at the pinned commit:

```sh
curl -sS https://raw.githubusercontent.com/<owner>/<repo>/vX.Y.Z/manifest.json | head -c 400
curl -sS -o /dev/null -w '%{http_code}\n' https://raw.githubusercontent.com/<owner>/<repo>/vX.Y.Z/plugin.js
```

Both must return the committed content and `200`.

## 5. Listing in the Community Marketplace (optional)

1. Add one line to `sources.txt` in `block/buzz-plugins` by pull request, or
   open the **List a plugin** issue form:

   ```
   https://github.com/<owner>/buzz-github-linkify vX.Y.Z
   ```

   Leave the folder off: the plugin is at the repository root.
2. The check comments with the result. A maintainer merges once it passes.
3. The listing appears after the next index publish. It is unverified until a
   maintainer reviews the pinned commit; push a new tag to update content, since
   a tag pin does not follow later commits.
4. Optionally add `buzz-listing.yaml` beside the manifest (tagline, description,
   category `developer-tools-and-integrations`, tags, setup steps, links). It is
   validated with unknown fields as errors.

## Non-goals

- No npm publish, no binary artifact, no CDN.
- No signing step in this repo; `buzzodz plugin sign <folder>` is the user's
  own action when their Buzz requires signatures.
