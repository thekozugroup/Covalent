import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Folder, Link, MonitorSmartphone, RefreshCw, Settings2 } from "lucide-react";
import { readFile, writeFile } from "node:fs/promises";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "./card.mjs";

const path = new URL("../index.html", import.meta.url);
const html = await readFile(path, "utf8");
const license = await readFile(new URL("./LICENSE", import.meta.url), "utf8");
const iconLicense = await readFile(new URL("./LUCIDE-LICENSE", import.meta.url), "utf8");
const markup = renderToStaticMarkup(h(Card, { hidden: true },
  h(CardHeader, null,
    h(CardTitle, null, "Link settings"),
    h(CardDescription, null, "Timing and deletion choices apply to every recipient.")),
  h(CardContent)));
const block = `<!-- shadcn:link-settings:start -->\n    <template id="link-settings-card">${markup}</template>\n    <!-- shadcn:link-settings:end -->`;
const icon = (component, size = 20) => h(component, { size, strokeWidth: 1.75, "aria-hidden": true, focusable: false });
const tabs = renderToStaticMarkup(h("nav", { role: "tablist", "aria-label": "Console sections", "aria-orientation": "horizontal" },
  ...[
    ["folders", "Links", Link],
    ["pair", "Devices", MonitorSmartphone],
    ["settings", "Settings", Settings2],
  ].map(([id, label, component]) => h("button", {
    key: id, type: "button", id: id + "-tab", role: "tab", "aria-selected": id === "folders",
    "aria-controls": id + "-panel", tabIndex: id === "folders" ? 0 : -1, "data-tab": id,
  }, icon(component, 18), h("span", null, label)))));
const artwork = await readFile(new URL("../icon.png", import.meta.url));
const iconUrl = "data:image/png;base64," + artwork.toString("base64");
let updated = html.replace(/<!-- shadcn:link-settings:start -->[\s\S]*?<!-- shadcn:link-settings:end -->/, block);
updated = updated.replace(/<!-- shadcn:tabs:start -->[\s\S]*?<!-- shadcn:tabs:end -->/, `<!-- shadcn:tabs:start -->\n    <!-- shadcn/ui components adapted under the following license:\n${license}
Lucide icons:
${iconLicense.replace(/^---$/gm, "")}-->\n      ${tabs}\n      <!-- shadcn:tabs:end -->`);
updated = updated.replace(/(<button[^>]*data-refresh[^>]*>)[\s\S]*?(<\/button>)/, `$1${renderToStaticMarkup(icon(RefreshCw, 18))}$2`);
updated = updated.replace(/(<span class="folder-icon"[^>]*>)[\s\S]*?(<\/span>)/, '$1' + renderToStaticMarkup(icon(Folder, 30)) + '$2');
updated = updated.replace(/<link rel="icon" [^>]*>/, '<link rel="icon" type="image/png" href="' + iconUrl + '" />');
updated = updated.replace(/<img class="app-icon" [^>]*>/, '<img class="app-icon" width="36" height="36" alt="" src="' + iconUrl + '" />');
if (!updated.includes('role="tablist"') || !updated.includes(iconUrl)) throw new Error("Missing navigation or icon");
if (!html.includes("<!-- shadcn:link-settings:start -->")) throw new Error("Missing component template marker");
if (process.argv.includes("--check")) {
  if (updated !== html) throw new Error("Run npm run build in packaging/web/shadcn");
} else await writeFile(path, updated);
