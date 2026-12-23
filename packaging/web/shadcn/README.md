# Console components

The shared settings panel uses shadcn/ui's MIT-licensed Card source, adapted to
semantic headings and Covalent's Kozu-valued theme. The original
registry source is retained in `upstream-card.tsx`; `card.mjs` is its JSX-free
React adaptation. Source: https://ui.shadcn.com/r/styles/new-york-v4/card.json

We render the Card at build time into a checked-in HTML template. The existing
console inserts its live controls into CardContent. No React runtime, CDN,
Tailwind runtime, or browser dependency is shipped. This deliberately adopts
the Card component without converting the existing console into a React app.

After editing the component:

```sh
cd packaging/web/shadcn
npm ci --ignore-scripts
npm run build
npm run check
```

Rust and Docker embed the generated `index.html` directly, as before.

The top tabs use native buttons and the tab controller in `tab-flow.js`.
The renderer embeds `packaging/unraid/icon.svg` in the header and favicon.
Regenerate the 256 px transparent PNG for Unraid when changing the artwork.

The navigation and refresh icons are genuine `lucide-react` 1.47.0 components,
rendered into inline SVG at build time. The pinned dependency and lockfile make
regeneration reproducible; the generated page includes the upstream ISC/MIT
notices retained in `LUCIDE-LICENSE`. Icons are decorative inside named buttons.
Source: https://lucide.dev/guide/react

The light and dark palettes live in app.css. The accessibility tests check
status, text, control and focus contrast against the corresponding surfaces.
