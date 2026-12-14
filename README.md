# GitHub Linkify for Buzz

Shows GitHub references in Buzz message text as links:

| Written | Links to |
| --- | --- |
| `owner/repo#123` | `https://github.com/owner/repo/issues/123` |
| `app#123` (configured alias) | the alias's repository, same path |
| `#123` | the default repository, only when one is set |

GitHub redirects `/issues/123` to the pull request when the number is a PR, so
one URL covers both. Messages are never edited, resent or fetched from GitHub;
only the rendering gets an anchor. Both target repositories and aliases are
configured on this machine, in **Settings → GitHub Linkify**.

## Install

1. Open Buzz → **Settings → Plugins → Manage plugins**.
2. Choose **Add**, then **Browse** under *Add from folder*, and pick this
   repository folder. (Browse, not drag-and-drop: a dragged folder is copied and
   cannot be reloaded.)
3. Install, then enable **GitHub Linkify**.
4. Open **Settings → GitHub Linkify** and add an alias or a default repository.

After editing `plugin.js`, call `plugin_reload` with the manifest id, or use the
plugin's reload control in Settings.

## Settings

- **Aliases**: a short name and a repository, such as `app` → `acme/app`. Then
  `app#123` links. Add, edit and remove rows; every change applies at once.
- **Default repository**: when set, a bare `#123` links there. Clear it and bare
  numbers stay plain text.

Values are validated before they are saved: the alias must start with a letter
or digit and use only letters, digits, dots, dashes or underscores; the
repository must be exactly `owner/repo`. Invalid stored values are dropped on
load rather than trusted.

Settings live in the app's `localStorage` under `buzz.github-linkify/v1`. Buzz
has no plugin storage API, so there is nothing shared, synced or written to disk
by this plugin. The settings are per Buzz installation (webview origin), not per
signed-in account.

## What it deliberately does not touch

The host hands an inline renderer only plain prose: links, mentions, channel
references and code spans are already split out before plugin matching runs.
On top of that, a match is skipped when it is glued to a word, path, mention,
shortcode or another reference, so `myapp#1`, `x/app#1`, `@app#1`, `##1` and
`app#1abc` stay text. Trailing `. , ; : ! ? ) ]` are not consumed.

## Limitations

- Needs a Buzz whose conversation contract has `registerInline`. On older hosts
  the Settings card still saves, and says references stay plain.
- Change a setting and each message is re-rendered; the plugin registers one new
  inline renderer per change and retires the earlier ones (their matchers return
  no ranges). A long session with many edits keeps a small number of retired
  matcher functions until the plugin reloads.
- Aliases are case-insensitive and stored lowercase. A bare `#123` and aliases
  only apply to plain text, never inside links or code.
- No network access, no message mutation, no hardcoded repositories.

## Development

```sh
node --check plugin.js   # parse check
node --test test/        # focused tests, no dependencies
```

There is no build step: `plugin.js` is the shipped ES module and uses
`ctx.react.createElement` only.

## Release

See `.agents/skills/publish-release/SKILL.md`. Commit and push changes as you
go; tagging and a Community Marketplace listing need an explicit request.
