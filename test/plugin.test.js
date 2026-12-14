import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compileMatcher,
  createController,
  createStore,
  resolveTarget,
  sanitizeConfig,
  validateAlias,
  validateRepo,
} from "../plugin.js";

const config = (overrides = {}) =>
  sanitizeConfig({
    aliases: { app: "acme/app", planning: "acme/roadmap" },
    defaultRepo: null,
    ...overrides,
  });

const ranges = (text, cfg) =>
  compileMatcher(cfg)(text).map((range) => text.slice(range.start, range.end));

test("plain owner/repo#123 links to the issues URL", () => {
  assert.deepEqual(resolveTarget("acme/app#42", config()), {
    repo: "acme/app",
    number: "42",
    url: "https://github.com/acme/app/issues/42",
  });
  assert.deepEqual(ranges("see acme/app#42 now", config()), ["acme/app#42"]);
});

test("an alias links through the configured repository", () => {
  assert.equal(
    resolveTarget("app#123", config()).url,
    "https://github.com/acme/app/issues/123",
  );
  assert.equal(
    resolveTarget("planning#106", config()).url,
    "https://github.com/acme/roadmap/issues/106",
  );
  assert.deepEqual(ranges("app#123 and planning#106", config()), [
    "app#123",
    "planning#106",
  ]);
});

test("an unknown alias is not linked and is not read as a plain reference", () => {
  assert.equal(resolveTarget("nope#1", config()), null);
  assert.deepEqual(ranges("nope#1", config()), []);
});

test("bare #123 links only with a default repository", () => {
  assert.deepEqual(ranges("see #123", config()), []);
  assert.equal(resolveTarget("#123", config()), null);
  const withDefault = config({ defaultRepo: "acme/roadmap" });
  assert.equal(
    resolveTarget("#123", withDefault).url,
    "https://github.com/acme/roadmap/issues/123",
  );
  assert.deepEqual(ranges("closes #123.", withDefault), ["#123"]);
});

test("code, URLs, mentions and glued text are left alone", () => {
  const cfg = config({ defaultRepo: "acme/roadmap" });
  // The host hands inline renderers prose with links, mentions and code
  // removed, so `acme/app#1` here arrives only when something qualifies a
  // boundary. Each case below must stay plain.
  for (const text of [
    "https://github.com/acme/app#1",
    "acme/app#1x",
    "acme/app#1_acme",
    "myapp#1",
    "@acme/app#1",
    "/acme/app#1",
    "foo#123",
    "##123",
    "acme/app#123abc",
  ]) {
    assert.deepEqual(ranges(text, cfg), [], text);
  }
});

test("punctuation around a reference is not consumed", () => {
  const cfg = config({ defaultRepo: "acme/roadmap" });
  assert.deepEqual(ranges("(acme/app#7)", cfg), ["acme/app#7"]);
  assert.deepEqual(ranges("[acme/app#7],", cfg), ["acme/app#7"]);
  // A slash after the number reads as a path fragment, so neither side links.
  assert.deepEqual(ranges("acme/app#7/#8", cfg), []);
  assert.deepEqual(ranges("acme/app#7, then #8", cfg), ["acme/app#7", "#8"]);
});

test("overlapping candidates do not double-match", () => {
  const cfg = config({ aliases: { app: "acme/app", appx: "acme/other" } });
  assert.deepEqual(ranges("app#1", cfg), ["app#1"]);
  assert.deepEqual(ranges("appx#1", cfg), ["appx#1"]);
});

test("reference numbers match GitHub's: positive decimal, no leading zero, capped", () => {
  const cfg = config({ defaultRepo: "acme/roadmap" });
  // GitHub numbers issues and pull requests with a signed 32-bit integer.
  assert.equal(resolveTarget("acme/app#0", cfg), null);
  assert.equal(resolveTarget("acme/app#01", cfg), null);
  assert.deepEqual(ranges("#0", cfg), []);
  assert.deepEqual(ranges("#01", cfg), []);
  assert.equal(
    resolveTarget("acme/app#2147483647", cfg).url,
    "https://github.com/acme/app/issues/2147483647",
  );
  // 0x7fffffff is the last issue number GitHub can have.
  assert.equal(resolveTarget("acme/app#2147483648", cfg), null);
  assert.equal(resolveTarget("acme/app#99999999999", cfg), null);
  assert.deepEqual(ranges("see acme/app#2147483648", cfg), []);
  assert.deepEqual(ranges("see #2147483647.", cfg), ["#2147483647"]);
});

test("resolveTarget rejects malformed references", () => {
  const cfg = config();
  for (const text of [
    "acme/#1",
    "/app#1",
    "acme/app#",
    "acme/app#x",
    "acme/app/tree#1",
    "./app#1",
    "acme/.#1",
  ]) {
    assert.equal(resolveTarget(text, cfg), null, text);
  }
});

test("config sanitizing drops invalid aliases and defaults", () => {
  const cfg = sanitizeConfig({
    aliases: {
      good: "acme/app",
      "BAD ALIAS": "acme/app",
      ok: "not a repo",
      "-bad": "acme/app",
    },
    defaultRepo: "not-a-repo",
  });
  assert.deepEqual(cfg.aliases, { good: "acme/app" });
  assert.equal(cfg.defaultRepo, null);
});

test("validators reject bad input", () => {
  assert.equal(validateAlias("app-2"), null);
  assert.ok(validateAlias("has space"));
  assert.ok(validateAlias(""));
  assert.equal(validateRepo("acme/app"), null);
  assert.equal(validateRepo("acme/app.js"), null);
  assert.ok(validateRepo("acme"));
  assert.ok(validateRepo("acme/app/extra"));
  assert.ok(validateRepo("-acme/app"));
  assert.ok(validateRepo("acme/.."));
});

test("store persists, reloads and notifies", () => {
  const data = new Map();
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
  const store = createStore(storage);
  let notified = 0;
  const stop = store.subscribe(() => notified++);
  assert.equal(store.setAlias("app", "acme/app"), null);
  store.setDefault("acme/roadmap");
  assert.equal(notified, 2);
  assert.equal(store.get().aliases.app, "acme/app");
  assert.equal(store.get().defaultRepo, "acme/roadmap");
  const reloaded = createStore(storage);
  assert.deepEqual(reloaded.get(), store.get());
  stop();
  store.removeAlias("app");
  assert.equal(notified, 2);
  assert.deepEqual(store.get().aliases, {});
});

test("a refused storage write keeps the change for the session and reports it", () => {
  const storage = {
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  const store = createStore(storage);
  const failure = store.setAlias("app", "acme/app");
  assert.match(failure, /local storage refused/);
  assert.equal(store.get().aliases.app, "acme/app");
});

test("a config change retires earlier renderers and links the new config", () => {
  const registrations = [];
  const ctx = {
    react: {},
    conversation: {
      registerInline: (entry) => registrations.push(entry),
    },
    settingsCards: { register: () => {} },
    effect: (fn) => fn(),
    reflect: { get: () => undefined },
  };
  const storage = {
    getItem: () => null,
    setItem: () => {},
  };
  const controller = createController(ctx, storage);
  assert.equal(registrations.length, 1);
  assert.equal(controller.supported, true);
  const first = registrations[0];
  controller.store.setAlias("app", "acme/app");
  assert.equal(registrations.length, 2);
  assert.equal(first.matches({ text: "app#1" }).length, 0);
  assert.deepEqual(registrations[1].matches({ text: "app#1" }), [
    { start: 0, end: 5 },
  ]);
});

test("apply registers the inline matcher and a Settings card", async () => {
  const { apply } = await import("../plugin.js");
  const registered = [];
  const cards = [];
  const effects = [];
  const ctx = {
    react: { createElement: () => null, useState: () => [null, () => {}], useSyncExternalStore: () => null },
    conversation: { registerInline: (entry) => registered.push(entry) },
    settingsCards: { register: (card) => cards.push(card) },
    effect: (fn) => {
      effects.push(fn);
      return fn();
    },
    reflect: { get: () => undefined },
  };
  apply(ctx);
  assert.equal(registered.length, 1);
  assert.equal(registered[0].id, "refs-1");
  assert.equal(registered[0].title, "GitHub references");
  assert.equal(typeof registered[0].component, "function");
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, "github-linkify");
  assert.equal(cards[0].title, "GitHub Linkify");
  assert.equal(effects.length, 1);
});

test("apply still registers Settings when the host cannot render inline text", async () => {
  const { apply } = await import("../plugin.js");
  const cards = [];
  const ctx = {
    react: { createElement: () => null },
    conversation: {},
    settingsCards: { register: (card) => cards.push(card) },
    effect: (fn) => fn(),
    reflect: { get: () => undefined },
  };
  apply(ctx);
  assert.equal(cards.length, 1);
});

// A minimal hook shim: one render pass, hook order fixed. Enough to prove the
// Settings card builds elements without a host or React installed.
function fakeReact() {
  let hooks = [];
  let index = 0;
  return {
    reset() {
      hooks = [];
      index = 0;
    },
    // A second render pass: hook state survives, order restarts.
    rerender() {
      index = 0;
    },
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children };
    },
    useState(initial) {
      const at = index++;
      if (!(at in hooks)) hooks[at] = initial;
      const set = (value) => {
        hooks[at] = typeof value === "function" ? value(hooks[at]) : value;
      };
      return [hooks[at], set];
    },
    useRef(initial) {
      const at = index++;
      if (!(at in hooks)) hooks[at] = { current: initial };
      return hooks[at];
    },
    useSyncExternalStore(_subscribe, getSnapshot) {
      index++;
      return getSnapshot();
    },
    useMemo(fn) {
      index++;
      return fn();
    },
    useEffect() {
      index++;
    },
  };
}

test("the Settings card renders with no aliases and no default", () => {
  const React = fakeReact();
  const cards = [];
  const ctx = {
    react: React,
    conversation: { registerInline: () => {} },
    settingsCards: { register: (card) => cards.push(card) },
    effect: (fn) => fn(),
    reflect: { get: () => undefined },
  };
  const controller = createController(ctx, {
    getItem: () => null,
    setItem: () => {},
  });
  const tree = controller.SettingsCard();
  assert.equal(tree.type, "section");
  const text = JSON.stringify(tree);
  assert.match(text, /GitHub Linkify/);
  assert.match(text, /No aliases yet/);
  assert.match(text, /Bare #123 does not link/);
});

test("the Settings card shows a saved alias and default", () => {
  const React = fakeReact();
  const cards = [];
  const ctx = {
    react: React,
    conversation: { registerInline: () => {} },
    settingsCards: { register: (card) => cards.push(card) },
    effect: (fn) => fn(),
    reflect: { get: () => ({}) },
  };
  const saved = JSON.stringify({
    version: 1,
    aliases: { app: "acme/app" },
    defaultRepo: "acme/roadmap",
  });
  const controller = createController(ctx, {
    getItem: () => saved,
    setItem: () => {},
  });
  const tree = controller.SettingsCard();
  const text = JSON.stringify(tree);
  assert.match(text, /app#123/);
  assert.match(text, /acme\/app/);
  assert.match(text, /Bare #123 currently links to acme\/roadmap/);
});

test("store.updateAlias renames an alias in one save", () => {
  const storage = { getItem: () => null, setItem: () => {} };
  const store = createStore(storage);
  store.setAlias("app", "acme/app");
  store.setAlias("planning", "acme/roadmap");
  store.updateAlias("app", "client", "acme/client");
  assert.deepEqual(store.get().aliases, {
    planning: "acme/roadmap",
    client: "acme/client",
  });
});

test("store.updateAlias never renames onto an existing alias, even same repo", () => {
  const storage = { getItem: () => null, setItem: () => {} };
  const store = createStore(storage);
  store.setAlias("app", "acme/app");
  store.setAlias("planning", "acme/roadmap");
  // Same target repository must not license the collision.
  const sameRepo = store.updateAlias("app", "planning", "acme/app");
  assert.equal(sameRepo, null);
  assert.deepEqual(store.get().aliases, {
    app: "acme/app",
    planning: "acme/roadmap",
  });
  // A different repository collides too, and both rows survive.
  const otherRepo = store.updateAlias("app", "planning", "acme/other");
  assert.equal(otherRepo, null);
  assert.deepEqual(store.get().aliases, {
    app: "acme/app",
    planning: "acme/roadmap",
  });
});

test("store.updateAlias still allows a same-name edit", () => {
  const storage = { getItem: () => null, setItem: () => {} };
  const store = createStore(storage);
  store.setAlias("app", "acme/app");
  store.setAlias("planning", "acme/roadmap");
  store.updateAlias("app", "app", "acme/app2");
  assert.deepEqual(store.get().aliases, {
    app: "acme/app2",
    planning: "acme/roadmap",
  });
});

test("the Settings card blocks a rename onto an existing alias, even same repo", () => {
  const React = fakeReact();
  const ctx = {
    react: React,
    conversation: { registerInline: () => {} },
    settingsCards: { register: () => {} },
    effect: (fn) => fn(),
    reflect: { get: () => undefined },
  };
  const storage = {
    getItem: () =>
      JSON.stringify({
        version: 1,
        aliases: { app: "acme/app", planning: "acme/roadmap" },
        defaultRepo: null,
      }),
    setItem: () => {},
  };
  const controller = createController(ctx, storage);
  // The shim never calls component functions, so Field/Input/Button stay
  // descriptor nodes; find them by their props, and walk array children.
  const nodes = (tree) => {
    const found = [];
    const walk = (node) => {
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (!node || typeof node !== "object") return;
      found.push(node);
      for (const child of node.children ?? []) walk(child);
      if (node.props?.children) walk(node.props.children);
    };
    walk(tree);
    return found;
  };
  const render = () => {
    const tree = controller.SettingsCard();
    React.rerender();
    return tree;
  };

  // Rows sort alphabetically, so the first Edit button starts editing `app`.
  let tree = render();
  nodes(tree)
    .find((n) => n.children?.includes("Edit") && n.props?.onClick)
    .props.onClick();
  tree = render();
  // The editing row's alias input is the one labelled with the original name.
  // First: typing a new, unique alias must keep the edit form mounted on the
  // original row (matched by original, not the typed draft) across a rerender.
  const aliasInput = () =>
    nodes(tree).find(
      (n) =>
        n.props?.onValueChange &&
        String(n.props["aria-label"] ?? "").startsWith("Alias (was"),
    );
  const editForm = () =>
    nodes(tree).find((n) => n.type === "form" && n.props?.key);
  aliasInput().props.onValueChange("ap");
  tree = render();
  assert.ok(editForm(), "edit form unmounted while typing a unique alias");
  assert.equal(editForm().props.key, "app");
  // Then: type the collision — same repository on purpose; that was the
  // loophole. The form is still the original row's, so the submit must fail.
  aliasInput().props.onValueChange("planning");
  tree = render();
  assert.ok(editForm(), "edit form unmounted while typing a colliding alias");
  editForm().props.onSubmit({ preventDefault() {} });
  const after = JSON.stringify(render());
  assert.match(after, /already in use/);
  assert.deepEqual(controller.store.get().aliases, {
    app: "acme/app",
    planning: "acme/roadmap",
  });
});
