import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import pairing from "../pairing-flow.js";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const app = read("app.js");

test("the offline kit uses production styles, tabs and templates without loading the server client", () => {
  const page = execFileSync(process.execPath, [fileURLToPath(new URL("../kit/render.mjs", import.meta.url))], { encoding: "utf8" });
  assert.ok(page.includes(read("app.css")));
  assert.ok(page.includes(read("tab-flow.js")));
  assert.ok(page.includes(read("index.html").match(/<template id="link-widget">[\s\S]*?<\/template>/)[0]));
  assert.doesNotMatch(page, /<script[^>]+src=|<link[^>]+href=|\/api\/v1\/|\{\{\w+\}\}/);
});

test("a completed or failed pairing clears the comparison and the next request shows its own code", () => {
  const elements = new Map();
  function $(selector) {
    if (!elements.has(selector)) elements.set(selector, { setAttribute(key, value) { this[key] = value; } });
    return elements.get(selector);
  }
  const document = { activeElement: null };
  $("[data-network-cancel]").focus = function () { document.activeElement = this; };
  const context = { $, document, networkPairing: null, pairing, relativeExpiry: () => "Expires soon", stopNetworkPolling() {}, startNetworkPolling() {} };
  runInNewContext(app.match(/function renderNetworkPairing\([^]*?\n\}/)[0], context);
  for (const state of ["awaiting_local_confirmation", "awaiting_peer_confirmation", "complete", "failed", "awaiting_local_confirmation"]) {
    const settled = state === "complete" || state === "failed";
    const canConfirm = state === "awaiting_local_confirmation";
    document.activeElement = $("[data-network-confirm]");
    context.renderNetworkPairing({
      pairingId: "pair-1", direction: "incoming", peerName: "Studio", state,
      authenticationString: "1234-5678-9012-3456", expiresAtUnixMs: 2_000_000_000_000,
    });
    assert.equal(document.activeElement, $(canConfirm ? "[data-network-confirm]" : "[data-network-cancel]"));
    assert.equal($("[data-network-comparison]").hidden, settled);
    assert.equal($("[data-network-confirm]").disabled, !canConfirm);
    assert.equal($("[data-network-confirm]").hidden, settled);
    assert.equal($("[data-network-code]").textContent, settled ? "" : "1234-5678-9012-3456");
    assert.equal($("[data-network-code]")["aria-label"], settled ? "" : "Confirmation code 1234 5678 9012 3456");
    assert.equal($("[data-network-expires]").textContent, settled ? "" : "Expires soon");
  }
  $("[data-network-card]").contains = element => element === $("[data-network-cancel]");
  $("[data-network-peer]").focus = function () { document.activeElement = this; };
  document.activeElement = $("[data-network-cancel]");
  context.renderNetworkPairing({ ...context.networkPairing, pairingId: "pair-2", peerName: "Library" });
  assert.equal(document.activeElement, $("[data-network-peer]"), "a different device cannot inherit the previous action");
  $("#network-pair-address").focus = function () { document.activeElement = this; };
  document.activeElement = $("[data-network-cancel]");
  context.renderNetworkPairing(null);
  assert.equal(document.activeElement, $("#network-pair-address"));
});

test("a condensed link keeps this recipient visible and refreshes its time independently", () => {
  const element = () => ({
    children: [],
    append(child) { this.children.push(child); },
    replaceChildren(...children) { this.children = children; },
  });
  const nodes = new Map([".widget-name", ".widget-state", ".widget-cadence", ".widget-time", ".tree-host", ".tree-branches"]
    .map((name) => [name, element()]));
  const card = { dataset: {}, querySelector: key => nodes.get(key) };
  const context = { document: { createElement: element }, folderDeviceId: "Local", linkState: () => "Syncing" };
  runInNewContext(app.match(/function updateLinkCard\([^]*?\n\}/)[0], context);
  const rows = ["Studio", "Library", "Tablet", "Local"].map(name => ({ displayName: name, key: name }));
  const render = time => context.updateLinkCard({ querySelector: () => card }, {}, [], { label: "Music", incoming: true },
    "Host", rows, "Every hour", time);
  render("Started at noon");
  const branches = nodes.get(".tree-branches").children;
  assert.deepEqual(branches.map(el => el.textContent), ["Studio", "Local", "+2 more"]);
  assert.equal(branches[1].children[0].textContent, "Here");
  assert.equal(nodes.get(".tree-host").children.length, 0);
  render("Started at noon");
  assert.equal(nodes.get(".tree-branches").children, branches);
  render("Started at 1 PM");
  assert.equal(nodes.get(".widget-time").textContent, "Started at 1 PM");
});

test("pairing restores outgoing codes, renders before a slow refresh, and ignores stale reads", async () => {
  const request = { pairingId: "pair-1", direction: "outgoing", state: "awaiting_local_confirmation" };
  const complete = { ...request, state: "complete" };
  const incoming = { ...request, pairingId: "pair-2", direction: "incoming" };
  let pending = [request];
  let release;
  const context = {
    accessReady: true, networkPairing: null, api() {},
    pairing: { network: { pending: async () => pending } },
    loadFolders: () => new Promise(resolve => { release = resolve; }),
    renderNetworkPairing(item) { context.networkPairing = item; },
  };
  runInNewContext(app.match(/async function refreshNetworkPairings\([^]*?\n\}/)[0], context);
  await context.refreshNetworkPairings();
  assert.equal(context.networkPairing, request);
  pending = [complete];
  const refresh = context.refreshNetworkPairings();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(context.networkPairing, complete);
  release();
  await refresh;
  pending = [complete, incoming];
  await context.refreshNetworkPairings();
  assert.equal(context.networkPairing, incoming);
  const late = context.refreshNetworkPairings();
  context.networkPairing = null;
  await late;
  assert.equal(context.networkPairing, null);
});

test("a late confirmation cannot replace a different pairing", async () => {
  let confirm, resolve;
  const context = {
    $: () => ({ addEventListener(_, fn) { confirm = fn; } }),
    accessReady: true, requireUnlocked: () => true, api() {},
    pairing: { network: { confirm: () => new Promise(done => { resolve = done; }) } },
    networkPairing: { pairingId: "first", state: "awaiting_local_confirmation" },
    renderNetworkPairing: assert.fail, focusPairing: assert.fail, say: assert.fail, fail: assert.fail,
  };
  runInNewContext(app.match(/\$\("\[data-network-confirm\]"\).addEventListener\([^]*?\n\}\);/)[0], context);
  const action = confirm();
  context.networkPairing = { pairingId: "second", state: "awaiting_local_confirmation" };
  resolve({ pairingId: "first", state: "complete" });
  await action;
  assert.equal(context.networkPairing.pairingId, "second");
});

test("newly mounted controls unlock to their own initial state, even after a poll", () => {
  const controls = [{ disabled: false }, { disabled: true }];
  const root = { querySelectorAll: () => controls };
  const context = { document: root, $: () => ({ setAttribute() {} }), folderMutationDisabledState: new WeakMap() };
  runInNewContext(app.match(/function setFolderMutationLock\([^]*?\n\}/)[0], context);
  context.setFolderMutationLock(true);
  controls.push({ disabled: false });
  context.setFolderMutationLock(true, root);
  assert.deepEqual(controls.map(c => c.disabled), [true, true, true]);
  context.setFolderMutationLock(false);
  assert.deepEqual(controls.map(c => c.disabled), [false, true, false]);
});

test("native navigation and reduced motion skip both transitions and disclosure animation", () => {
  let reduced = true, changes = 0;
  const context = { document: { startViewTransition: assert.fail }, matchMedia: () => ({ matches: reduced }) };
  for (const name of ["transitionLink", "reveal"]) {
    runInNewContext(app.match(new RegExp("function " + name + "\\([^]*?\\n\\}"))[0], context);
  }
  const item = { animate: assert.fail };
  context.reveal(item);
  context.transitionLink(item, () => changes++);
  reduced = false;
  context.transitionLink(item, () => changes++, true);
  assert.equal(changes, 2);
});

test("a click that starts on one pairing cannot finish on another", () => {
  const handlers = {};
  const context = { $: () => ({ addEventListener(name, fn) { handlers[name] = fn; } }), networkPairing: { pairingId: "one" } };
  runInNewContext(app.match(/let pressedPairingId[^]*?\n\}, true\);/)[0], context);
  let blocked = 0;
  const click = { detail: 1, preventDefault() {}, stopPropagation() { blocked++; } };
  handlers.pointerdown();
  context.networkPairing = { pairingId: "two" };
  handlers.click(click);
  handlers.pointerdown();
  handlers.click(click);
  handlers.click({ ...click, detail: 0 });
  assert.equal(blocked, 1);
});

test("link navigation cleans up its transition and falls back to a single reveal", async () => {
  const classes = new Set();
  let changes = 0, reveals = 0;
  const context = { document: {}, matchMedia: () => ({ matches: false }) };
  for (const name of ["transitionLink", "reveal"]) {
    runInNewContext(app.match(new RegExp("function " + name + "\\([^]*?\\n\\}"))[0], context);
  }
  const item = { animate() { reveals++; }, classList: { add: key => classes.add(key), remove: key => classes.delete(key) } };
  context.transitionLink(item, () => changes++);
  assert.deepEqual([changes, reveals], [1, 1]);
  context.document.startViewTransition = fn => { fn(); return { finished: Promise.resolve() }; };
  context.transitionLink(item, () => changes++);
  assert.ok(classes.has("moving-link"));
  await Promise.resolve();
  assert.equal(classes.size, 0);
  assert.deepEqual([changes, reveals], [2, 1]);
});
