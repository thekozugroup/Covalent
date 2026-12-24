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
  const context = { $, document, pairing, relativeExpiry: () => "Expires soon", stopNetworkPolling() {}, startNetworkPolling() {} };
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
