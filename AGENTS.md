# Agent Instructions

Buzz GitHub Linkify is a single-file Buzz plugin: `manifest.json` plus one
self-contained ES module, `plugin.js`. There is no bundler and no runtime
dependency. Read the host contract before changing plugin code:

- `https://github.com/block/buzz-app/blob/main/docs/plugin-authoring-guide.md`
- `https://github.com/block/buzz-app/blob/main/docs/plugins.md`
- Author types: `https://github.com/block/buzz-app/blob/main/src/plugins/author.ts`

## Rules

- `plugin.js` stays one module with no imports. React comes from `ctx.react`;
  use `React.createElement`, not JSX.
- No work at module top level beyond constants. All registration happens in
  `apply`, and anything long-lived is owned by `ctx.effect`.
- Never rewrite message content. Anchors are presentation-only.
- No network requests, no hardcoded private repositories, no analytics.
- Keep every setting in `localStorage`; Buzz has no plugin storage API.
- Validate every stored value again on load. Treat `localStorage` as untrusted.

## Verify

```sh
node --check plugin.js
node --test test/
```

Both must pass before a change is considered done. Tests cover matching
boundaries, config validation and persistence, and the `apply` registration
surface against a stub host.

## Commits and pushes

Commit and push as you go, granularly: one logical change per commit, pushed
once it passes **Verify**. Never batch unrelated work into a single commit, and
never leave finished work sitting unpushed. Stage explicit paths, never
`git add .`.

Every commit carries the attribution trailers from the harness plus
`--trailer "$(claudecommitsig)"`; append them rather than typing them in.

## Release

Follow `.agents/skills/publish-release/SKILL.md`. Commits and pushes are
routine. Tagging, signing and a Community Marketplace listing still need an
explicit request.
