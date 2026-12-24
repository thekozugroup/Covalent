// Build the offline catalogue with the same styles, tabs and card as the embedded console.
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const consoleHTML = read("../index.html");
function fragment(pattern, source = consoleHTML) {
  const match = pattern.exec(source);
  if (!match) throw new Error("Update the kit for the new console markup: " + pattern);
  return match[1];
}

const app = read("../app.js");
const parts = {
  motion: fragment(/(function reveal\([^]*?\n\})/, app) + "\n" + fragment(/(function transitionLink\([^]*?\n\})/, app),
  styles: read("../app.css"),
  tabs: fragment(/(<nav role="tablist"[\s\S]*?<\/nav>)/),
  navigation: read("../tab-flow.js"),
  icon: fragment(/(<img class="app-icon"[^>]+>)/),
  refresh: fragment(/(<button [^>]*data-refresh [\s\S]*?<\/button>)/),
  widget: fragment(/(<template id="link-widget">[\s\S]*?<\/template>)/),
  choices: fragment(/(<fieldset>\s*<legend>When should this link run\?[\s\S]*?<\/fieldset>)/),
  pairing: fragment(/(<section class="card pairing-consent"[\s\S]*?<\/section>)/),
  back: fragment(/(<button [^>]*data-back-links[\s\S]*?<\/button>)/),
};
const page = read("catalog.html").replace(/\{\{(\w+)\}\}/g, (_, name) => {
  if (!Object.hasOwn(parts, name)) throw new Error("Unknown kit fragment " + name);
  return parts[name];
});
process.stdout.write(page);
