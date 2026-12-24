---
name: Covalent server console
description: A folder sync console with horizontal tabs and host-to-recipient diagrams.
colors:
  primary: "#171b20"
  primary-hover: "#343a40"
  canvas: "#f2f4f6"
  surface: "#ffffff"
  selected: "#e5f2ff"
  text: "#14181c"
  muted: "#56616c"
  border: "#e3e7eb"
  success: "#076645"
  danger: "#b02134"
typography:
  display:
    fontFamily: "Truffle, ABC Diatype Rounded, ui-rounded, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "Truffle, ABC Diatype Rounded, ui-rounded, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 650
    letterSpacing: "-0.022em"
  body:
    fontFamily: "ABC Diatype Rounded, ui-rounded, system-ui, sans-serif"
    fontSize: "1rem"
    lineHeight: 1.5
rounded:
  control: "100px"
  field: "14px"
  row: "18px"
  card: "30px"
spacing:
  control: "8px"
  section: "24px"
  card: "28px"
  workspace: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  share-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
    padding: "28px"
---

# Covalent console UI kit

From the repository root, run `node packaging/web/kit/render.mjs > /tmp/covalent-ui-kit.html` and open the resulting file in a browser. The kit runs offline with sample data. It reads the console stylesheet, icon, navigation, link template and schedule choices at build time. The live server does not serve the kit or load its demonstration code.

Switch themes, try the tab keys, change the link state and expand **View HTML** under an example. The [operator journey](docs/product/ui-tour.md#dockerunraid-web-console) covers the corresponding live flows.

## Foundations

Use the tokens at the top of [app.css](packaging/web/app.css). Add any new semantic color to both palettes and test the foreground and background pair in `accessibility-contract.test.mjs`. System appearance controls the console. The kit can also preview each theme explicitly.

- Use local rounded fonts with a system fallback. Keep code, addresses and pairing groups in monospace.
- Keep the page flat. Use an opaque surface for reading, a pale inset for grouped rows and translucent material for controls over content. Maintain legibility with blur disabled.
- Use the layered slate-blue Icon Composer rings for macOS and the matching exports for the console and Unraid. Use the folder SF Symbol on macOS and the standard Lucide Folder outline in the web console. Keep brand marks off folders.
- Use 8 px between related controls, 12 px between a label and group, 16 px between fields and 24 px between sections. The desktop workspace is at most 944 px wide. At 700 px and below use 16 px gutters, 20 px insets and 26 px card corners.
- Pair a single primary action with neutral alternatives. Minimum target height is 44 px, or 48 px with a coarse pointer. Keep equal widths for adjacent actions. Allow long labels to wrap.

## Component rules

| Component | Use |
| --- | --- |
| Top tabs | Keep Links, Devices and Settings in one tab list. The selected tab uses a solid fill. Focus changes the fill again. Leave the tab edges free of lines and shadows. |
| Link card | Use one button per folder. Name the host, recipients, cadence and most recent state. Keep the local device visible when condensing the roster. Show a time only when the server provides one. |
| Detail | Group the host and schedule above recipient rows. Offer actions only for devices the current server can control. Keep transfer history and configuration in disclosures. |
| Forms | Label each field. Put the preview above the send action. Preserve typed values and focus during polling. Keep deletion choices explicit. |
| Pairing | Show the code and expiry during comparison. Clear them when the pairing completes or fails. Dismissal remains a user action. |
| Feedback | Pair state colors with text. Offer a recovery step for an error. Keep the destructive action separate from the safe cancel button. |
| Motion | Use the same easing for brief responses. Transition a card into detail only when motion is allowed. Preserve keyboard focus and back navigation. |

## Maintaining the kit

Edit the shared stylesheet and production markup first. Update the scenarios in [catalog.html](packaging/web/kit/catalog.html) if a component changes. Regenerate the kit and run `node --test packaging/web/tests/*.test.mjs`. Generated tab and settings markup uses the [existing renderer](packaging/web/shadcn/README.md). No client-side framework or network dependency is required.
