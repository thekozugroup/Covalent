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
Edit the rings and glass material in Apple's Icon Composer using packaging/web/Covalent.icon.
From packaging/web, export both macOS renditions before regenerating the HTML.

```sh
xcrun ictool Covalent.icon --export-image --platform macOS --rendition Default --width 80 --height 80 --scale 1 --output-file icon.png
xcrun ictool Covalent.icon --export-image --platform macOS --rendition Default --width 256 --height 256 --scale 1 --output-file ../unraid/icon.png
```

The navigation and refresh icons are genuine `lucide-react` 1.47.0 components,
rendered into inline SVG at build time. The pinned dependency and lockfile make
regeneration reproducible; the generated page includes the upstream ISC/MIT
notices retained in `LUCIDE-LICENSE`. Icons are decorative inside named buttons.
Source: https://lucide.dev/guide/react

The light and dark palettes live in app.css. The accessibility tests check
status, text, control and focus contrast against the corresponding surfaces.
