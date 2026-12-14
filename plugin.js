// Buzz GitHub Linkify: shows `owner/repo#123`, configured `alias#123` and an
// optional bare `#123` as GitHub issue links in message text. The message is
// never changed; only its display gets an anchor. GitHub redirects
// `/issues/123` to the pull request when the number is a PR.

export const inject = ["react", "conversation", "settingsCards"];

const STORAGE_KEY = "buzz.github-linkify/v1";
const MAX_ALIASES = 200;
const MAX_ALIAS_LENGTH = 64;
const ISSUE_BASE = "https://github.com";

// GitHub owners are letters, digits and dashes, and do not end in a dash.
const OWNER_SOURCE = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?";
const REPO_SOURCE = "[A-Za-z0-9._-]+";
// GitHub numbers issues and pull requests with a positive signed 32-bit
// integer; no leading zero, no number past 0x7fffffff.
const NUMBER_SOURCE = "(?:[1-9]\\d{0,9})";
const PLAIN_SOURCE = `${OWNER_SOURCE}/${REPO_SOURCE}#${NUMBER_SOURCE}`;
const OWNER_RE = new RegExp(`^${OWNER_SOURCE}$`, "u");
const REPO_NAME_RE = /^[A-Za-z0-9._-]{1,100}$/u;
const ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
// Glued to a word, path, mention or shortcode: not a reference.
const BEFORE = /[\p{L}\p{N}_.\-\/@#\\&:]/u;
// A trailing period or bracket ends a sentence; these continue the reference.
const AFTER = /[\p{L}\p{N}_/\-&#]/u;
const LINK_STYLE = {
  color: "var(--text-link, inherit)",
  textDecoration: "underline",
  textUnderlineOffset: "2px",
};
const EMPTY = Object.freeze([]);

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

export function validateAlias(value) {
  if (typeof value !== "string" || !value) return "Enter an alias.";
  if (value.length > MAX_ALIAS_LENGTH) {
    return `An alias is at most ${MAX_ALIAS_LENGTH} characters.`;
  }
  if (!ALIAS_RE.test(value)) {
    return "Use letters, digits, dots, dashes or underscores, starting with a letter or digit.";
  }
  return null;
}

export function validateRepo(value) {
  if (typeof value !== "string" || !value.trim()) {
    return "Enter a repository as owner/repo.";
  }
  const match = /^([^/\s]+)\/([^/\s]+)$/u.exec(value.trim());
  if (!match) return "Use owner/repo, with one slash.";
  const owner = match[1];
  const repo = match[2];
  if (!OWNER_RE.test(owner)) {
    return "The owner has letters, digits or dashes, without a leading or trailing dash.";
  }
  if (
    !REPO_NAME_RE.test(repo) ||
    !/[A-Za-z0-9]/u.test(repo) ||
    /^\.{1,2}$/u.test(repo)
  ) {
    return "The repository name has letters, digits, dots, dashes or underscores.";
  }
  return null;
}

export function sanitizeConfig(input) {
  const source = input && typeof input === "object" ? input : {};
  const aliases = {};
  const given = source.aliases;
  if (given && typeof given === "object" && !Array.isArray(given)) {
    for (const [rawAlias, rawRepo] of Object.entries(given)) {
      if (Object.keys(aliases).length >= MAX_ALIASES) break;
      const alias = String(rawAlias).trim().toLowerCase();
      if (validateAlias(alias) || validateRepo(rawRepo)) continue;
      aliases[alias] = rawRepo.trim();
    }
  }
  const fallback =
    typeof source.defaultRepo === "string" ? source.defaultRepo.trim() : null;
  const defaultRepo = fallback && !validateRepo(fallback) ? fallback : null;
  return Object.freeze({ aliases: Object.freeze(aliases), defaultRepo });
}

function readConfig(storage) {
  if (!storage) return sanitizeConfig(null);
  try {
    const raw = storage.getItem(STORAGE_KEY);
    return raw ? sanitizeConfig(JSON.parse(raw)) : sanitizeConfig(null);
  } catch {
    return sanitizeConfig(null);
  }
}

/** Configuration plus the listeners that re-render the messages already on
 * screen when it changes. */
export function createStore(storage) {
  let config = readConfig(storage);
  const listeners = new Set();
  const replace = (next) => {
    config = sanitizeConfig(next);
    let failure = null;
    if (storage) {
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, ...config }));
      } catch (reason) {
        const detail =
          reason instanceof Error && reason.message ? ` (${reason.message})` : "";
        failure = `Saved for this session only; local storage refused the write${detail}.`;
      }
    }
    for (const listener of listeners) listener();
    return failure;
  };
  return {
    get: () => config,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setAlias(alias, repo) {
      return replace({ ...config, aliases: { ...config.aliases, [alias]: repo } });
    },
    updateAlias(original, alias, repo) {
      if (alias === original) {
        return replace({ ...config, aliases: { ...config.aliases, [alias]: repo } });
      }
      // A rename onto an existing alias would silently overwrite that row.
      if (config.aliases[alias]) return null;
      const aliases = { ...config.aliases };
      delete aliases[original];
      aliases[alias] = repo;
      return replace({ ...config, aliases });
    },
    removeAlias(alias) {
      const aliases = { ...config.aliases };
      delete aliases[alias];
      return replace({ ...config, aliases });
    },
    setDefault(repo) {
      return replace({ ...config, defaultRepo: repo });
    },
  };
}

/** The GitHub target for a matched reference, or null when it is ambiguous. */
export function resolveTarget(text, config) {
  const match = /^(.*)#([1-9]\d{0,9})$/u.exec(text);
  if (!match) return null;
  // GitHub numbers these with a signed 32-bit integer; past it is no one's.
  if (Number(match[2]) > 0x7fffffff) return null;
  const base = match[1];
  const number = match[2];
  let repo;
  if (base.includes("/")) {
    if (validateRepo(base)) return null;
    repo = base;
  } else if (base) {
    repo = config.aliases[base.toLowerCase()];
  } else {
    repo = config.defaultRepo;
  }
  if (!repo) return null;
  return { repo, number, url: `${ISSUE_BASE}/${repo}/issues/${number}` };
}

/** Builds the range matcher for one plain-text segment. The host hands inline
 * renderers text with links, mentions and code already removed. */
export function compileMatcher(config) {
  const aliases = Object.keys(config.aliases).sort((a, b) => b.length - a.length);
  const sources = [PLAIN_SOURCE];
  if (aliases.length) {
    sources.push(`(?:${aliases.map(escapeRegExp).join("|")})#${NUMBER_SOURCE}`);
  }
  if (config.defaultRepo) sources.push(`#${NUMBER_SOURCE}`);
  // An alias is a whole word on its own, so it is wrapped: `app#1` must not
  // match the tail of `myapp#1`.
  const pattern = new RegExp(`(?:${sources.join("|")})`, "giu");
  return (text) => {
    if (typeof text !== "string" || !text) return EMPTY;
    const ranges = [];
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (start > 0 && BEFORE.test(text[start - 1])) continue;
      if (end < text.length && AFTER.test(text[end])) continue;
      if (!resolveTarget(match[0], config)) continue;
      ranges.push({ start, end });
    }
    return ranges;
  };
}

function storageOrNull() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// Settings controls, used as a fallback on hosts without `ui`.
function PlainField(React) {
  return function FallbackField({ label, description, error, children }) {
    return React.createElement(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: "var(--space-1)" } },
      React.createElement("span", { className: "text-label-sm" }, label),
      children,
      error
        ? React.createElement("span", { role: "alert", className: "text-label-sm" }, error)
        : null,
      description && !error
        ? React.createElement("span", { className: "text-label-sm" }, description)
        : null,
    );
  };
}

function PlainInput(React) {
  return function FallbackInput({ value, onValueChange, placeholder, "aria-label": label }) {
    return React.createElement("input", {
      value,
      placeholder,
      "aria-label": label,
      onChange: (event) => onValueChange(event.target.value),
    });
  };
}

function PlainButton(React) {
  return function FallbackButton({ children, onClick, type, disabled }) {
    return React.createElement(
      "button",
      { type: type ?? "button", onClick, disabled },
      children,
    );
  };
}

/** Owns the config, the inline renderer and its live re-registration. Exported
 * so tests drive the same path `apply` uses. */
export function createController(ctx, storage = storageOrNull()) {
  const React = ctx.react;
  const store = createStore(storage);
  const FallbackField = PlainField(React);
  const FallbackInput = PlainInput(React);
  const FallbackButton = PlainButton(React);
  const supported = typeof ctx.conversation?.registerInline === "function";
  let generation = 0;

  function ReferenceLink({ text }) {
    const config = React.useSyncExternalStore(store.subscribe, store.get, store.get);
    const target = resolveTarget(text, config);
    if (!target) return text;
    return React.createElement(
      "a",
      {
        href: target.url,
        title: target.url,
        target: "_blank",
        rel: "noopener noreferrer",
        style: LINK_STYLE,
      },
      text,
    );
  }

  // `ctx.conversation.registerInline` has no unregister handle and an id cannot
  // be reused, so each settings change registers one new renderer and retires
  // every earlier one. That changes the registry snapshot, which is what
  // re-renders the messages already on screen.
  function register() {
    if (!supported) return;
    generation += 1;
    const current = generation;
    const match = compileMatcher(store.get());
    ctx.conversation.registerInline({
      id: `refs-${current}`,
      title: "GitHub references",
      matches(content) {
        if (current !== generation || !content || content.reaction) return EMPTY;
        return match(content.text);
      },
      component: ReferenceLink,
    });
  }

  function SettingsCard() {
    const h = React.createElement;
    const ui = ctx.reflect.get("ui");
    const Field = ui?.Field ?? FallbackField;
    const Input = ui?.Input ?? FallbackInput;
    const Button = ui?.Button ?? FallbackButton;
    const config = React.useSyncExternalStore(store.subscribe, store.get, store.get);
    const [aliasDraft, setAliasDraft] = React.useState("");
    const [repoDraft, setRepoDraft] = React.useState("");
    const [addError, setAddError] = React.useState(null);
    const [editing, setEditing] = React.useState(null);
    const [editError, setEditError] = React.useState(null);
    const [defaultDraft, setDefaultDraft] = React.useState(config.defaultRepo ?? "");
    const [defaultError, setDefaultError] = React.useState(null);
    const [saveWarning, setSaveWarning] = React.useState(null);
    const warn = (failure) => setSaveWarning(failure ?? null);

    const addAlias = (event) => {
      event.preventDefault();
      const alias = aliasDraft.trim().toLowerCase();
      const repo = repoDraft.trim();
      const problem =
        validateAlias(alias) ??
        validateRepo(repo) ??
        (config.aliases[alias] ? `The alias “${alias}” is already in use.` : null) ??
        (Object.keys(config.aliases).length >= MAX_ALIASES
          ? `At most ${MAX_ALIASES} aliases.`
          : null);
      if (problem) {
        setAddError(problem);
        return;
      }
      setAddError(null);
      warn(store.setAlias(alias, repo));
      setAliasDraft("");
      setRepoDraft("");
    };

    const saveEdit = (event) => {
      event.preventDefault();
      if (!editing) return;
      const alias = editing.alias.trim().toLowerCase();
      const repo = editing.repo.trim();
      const problem =
        validateAlias(alias) ??
        validateRepo(repo) ??
        (alias !== editing.original && config.aliases[alias]
          ? `The alias “${alias}” is already in use.`
          : null);
      if (problem) {
        setEditError(problem);
        return;
      }
      setEditError(null);
      warn(
        alias === editing.original
          ? store.setAlias(alias, repo)
          : store.updateAlias(editing.original, alias, repo),
      );
      setEditing(null);
    };

    const saveDefault = (event) => {
      event.preventDefault();
      const repo = defaultDraft.trim();
      const problem = validateRepo(repo);
      if (problem) {
        setDefaultError(problem);
        return;
      }
      setDefaultError(null);
      warn(store.setDefault(repo));
    };

    const clearDefault = () => {
      setDefaultDraft("");
      setDefaultError(null);
      warn(store.setDefault(null));
    };

    const rows = Object.keys(config.aliases)
      .sort()
      .map((alias) => {
        if (editing?.original === alias) {
          return h(
            "form",
            {
              key: alias,
              onSubmit: saveEdit,
              style: { display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "flex-end" },
            },
            h(
              Field,
              { label: "Alias" },
              h(Input, {
                value: editing.alias,
                onValueChange: (value) => setEditing({ ...editing, alias: value }),
                "aria-label": `Alias (was ${editing.original})`,
              }),
            ),
            h(
              Field,
              { label: "Repository", error: editError },
              h(Input, {
                value: editing.repo,
                onValueChange: (value) => setEditing({ ...editing, repo: value }),
                "aria-label": `Repository for ${editing.alias}`,
              }),
            ),
            h(Button, { type: "submit", variant: "prominent" }, "Save"),
            h(
              Button,
              {
                onClick: () => {
                  setEditing(null);
                  setEditError(null);
                },
              },
              "Cancel",
            ),
          );
        }
        return h(
          "div",
          {
            key: alias,
            style: { display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" },
          },
          h("code", null, `${alias}#123`),
          h("span", null, `→ ${config.aliases[alias]}`),
          h(
            Button,
            {
              size: "xs",
              onClick: () => {
                setEditError(null);
                setEditing({ original: alias, alias, repo: config.aliases[alias] });
              },
            },
            "Edit",
          ),
          h(Button, { size: "xs", onClick: () => warn(store.removeAlias(alias)) }, "Remove"),
        );
      });

    return h(
      "section",
      {
        "aria-labelledby": "github-linkify-title",
        style: { display: "flex", flexDirection: "column", gap: "var(--space-3)" },
      },
      h(
        "header",
        null,
        h("h2", { id: "github-linkify-title" }, "GitHub Linkify"),
        h(
          "p",
          null,
          "Plain references in messages become GitHub issue links. Messages are never rewritten; only the display changes.",
        ),
      ),
      supported
        ? null
        : h(
            "p",
            { role: "status" },
            "This Buzz version does not render inline plugin text, so references stay plain. These settings are saved for when it does.",
          ),
      h(
        "section",
        { style: { display: "flex", flexDirection: "column", gap: "var(--space-2)" } },
        h("h3", null, "Aliases"),
        h("p", null, "Aliases link a short name to a repository, such as app → owner/app."),
        rows.length ? rows : h("p", null, "No aliases yet."),
        h(
          "form",
          {
            onSubmit: addAlias,
            style: { display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "flex-end" },
          },
          h(
            Field,
            { label: "Alias", error: addError },
            h(Input, {
              value: aliasDraft,
              onValueChange: setAliasDraft,
              placeholder: "app",
              "aria-label": "Alias",
            }),
          ),
          h(
            Field,
            { label: "Repository" },
            h(Input, {
              value: repoDraft,
              onValueChange: setRepoDraft,
              placeholder: "owner/repo",
              "aria-label": "Repository",
            }),
          ),
          h(Button, { type: "submit", variant: "prominent" }, "Add alias"),
        ),
      ),
      h(
        "section",
        { style: { display: "flex", flexDirection: "column", gap: "var(--space-2)" } },
        h("h3", null, "Default repository"),
        h(
          "p",
          null,
          "With a default set, a bare #123 links to that repository. Clear it to leave bare numbers as text.",
        ),
        h(
          "form",
          {
            onSubmit: saveDefault,
            style: { display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "flex-end" },
          },
          h(
            Field,
            { label: "Repository", error: defaultError },
            h(Input, {
              value: defaultDraft,
              onValueChange: setDefaultDraft,
              placeholder: "owner/repo",
              "aria-label": "Default repository",
            }),
          ),
          h(Button, { type: "submit", variant: "prominent" }, "Save"),
          config.defaultRepo ? h(Button, { onClick: clearDefault }, "Clear") : null,
        ),
        h(
          "p",
          null,
          config.defaultRepo
            ? `Bare #123 currently links to ${config.defaultRepo}.`
            : "Bare #123 does not link.",
        ),
      ),
      saveWarning ? h("p", { role: "alert" }, saveWarning) : null,
    );
  }

  register();
  ctx.settingsCards.register({
    id: "github-linkify",
    title: "GitHub Linkify",
    component: SettingsCard,
  });
  ctx.effect(() => store.subscribe(register));
  return { store, register, SettingsCard, supported };
}

export function apply(ctx) {
  createController(ctx);
}
