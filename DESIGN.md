---
name: Covalent server console
description: A folder sync console with horizontal tabs and host-to-recipient diagrams.
colors:
  primary: "#075ae5"
  primary-hover: "#0646bd"
  canvas: "#f5f6f8"
  surface: "#ffffff"
  selected: "#dce0e6"
  text: "#1b1f26"
  muted: "#535c69"
  border: "#dce0e6"
  success: "#137448"
  danger: "#bf000f"
typography:
  display:
    fontFamily: "ABC Diatype Rounded, ui-rounded, system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 400
    lineHeight: 1.15
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "ABC Diatype Rounded, ui-rounded, system-ui, sans-serif"
    fontSize: "1.9rem"
    fontWeight: 400
    letterSpacing: "-0.025em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "16px"
    lineHeight: 1.6
rounded:
  control: "8px"
  card: "20px"
spacing:
  control: "6px"
  section: "24px"
  card: "24px"
  workspace: "48px"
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
    padding: "24px"
---

# Covalent server console

## Overview

Keep the device sending files and each recipient visible together. Use the interlocking rings on a cobalt gradient tile for the console, browser tab and Unraid. Use the folder glyph for individual links.

## Colors and typography

Use the light and dark tokens in packaging/web/app.css. Blue identifies the host and primary controls. Status text accompanies each status color. Use the rounded system fallback when ABC Diatype Rounded is unavailable and monospace for diagram labels.

## Layout

Keep Links, Devices and Settings in a horizontal tab list. Move it below the brand and connection state on narrow screens. Center the workspace at up to 1080px. A single link uses a wide diagram on desktop. Multiple links use a responsive grid. The detail page contains the transfer controls.

## Interaction

Keep 44px minimum button heights and 48px touch targets. Use a raised tonal fill for the selected tab and an inverted fill for keyboard focus. Honor reduced motion for transitions.

## Components

Top tabs and the shadcn Card are generated static HTML. Lucide icons use a consistent 1.75 stroke. Native disclosures reveal recipient setup, transfer details, and advanced settings. Every member sees the source and complete recipient list. Other recipients are informational rows on a receiver; its controls apply only to its own copy. Routine status polling retains typed input and focus. Settings affect all recipients; removing a recipient keeps existing files.

## Do's and Don'ts

- Keep one card per share and list its recipients together.
- Put a clear Add recipient action beside routine share actions.
- Keep the Covalent logo visible above mobile tabs.
- Preserve code comparison, explicit deletion choices, and useful error recovery.
- Do not reintroduce metric cards or repeat routine status explanations.
- Do not add decorative motion or a runtime framework.
