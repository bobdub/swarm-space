# /remix — Elemental Alchemy Lab

A creator surface where users draw, assign **real chemical elements and
molecules**, and watch the project's **UQRC field engine** evolve them
into living assets. There is no separate physics — every Lab tick runs
through `src/lib/uqrc/field.ts`, the same engine that drives Brains,
Builder Mode, and the Neural Network bus.

Route: `/remix` (lazy-loaded, behind `<AuthGuard/>`).

## Tabs

- **Infinity** — where Infinity paints (`docs/features/infinity-art.md`).
- **Lab** — 2D vector canvas + element/molecule picker + UQRC live HUD.
  Strokes carry pressure (→ local energy density), elements come from
  `SHELL_DEFS ∪ INNER_SYMBOLS`, molecules from `moleculeCatalog`. Mint
  emits a media-coin asset that propagates over the existing mesh.
- **Brains** — gallery of remixable Project Brain universes
  (placeholder in scaffold stage).
- **Assets** — minted molecules / structures, with “Drop into Brain”
  and “Open in Lab” actions (placeholder in scaffold stage).

## UQRC pipeline (single continuous operator flow)

```text
   2D drawing → seed u(0)
        │  inject(symbol, amplitude=Z/30, axis=0)
        │  pin(symbol, target=shellPin, axis=1)
        │  inject(bond, amplitude=order·0.15, axis=2)
        ▼
   step(field) at 4 Hz   ──► render from u(t)
        │                       (atoms, bonds = commutator strength,
        │                        background = curvatureMap)
        ▼
   Mint   ──► serializeField  +  mediaCoin.standalone
        ▼
   Drop   ──► registerCustomPrefab(prefab)
              (Builder Bar reads static ∪ runtime overlay)
```

## Mixing colours

Materials mix where they meet on the canvas, while you draw (December 2026 plan
"Teach Infinity to draw", piece 2).

- `pigmentMixer.ts` says what colour materials make together. It mixes like
  paint (Kubelka–Munk in each channel), so Water over Gold is green. Every mix
  has a recipe of at most 6 whole parts, such as 2 Gold + 1 Water. The weight of
  a material's atoms sets how strongly it colours.
- `wetPaint.ts` is the brush. Crossing another material it goes half and half,
  then wipes itself clean over about 60 px. The line underneath stays as it was.
- `labField.ts` is stirred by each finished stroke. Its Q-score and curvature
  brighten and deepen the next strokes through `fieldElementColor.ts`. A new
  drawing starts in a calm field, so the same strokes give the same colours.
- A mixed line is saved as several strokes of one colour each, in the picture
  format every release can read. At most 160 pieces are kept unless there are
  more lines than that; the shortest mixes go first.
- Mixing costs nothing: you pay for the material on your brush.

## Sharing creations

`src/lib/remix/creationSync.ts` shares minted pieces, pictures, tools and rods.
A new creation goes to everyone connected. On connecting, and every 2 minutes,
a device sends each peer the ids it holds and gets back the creations it lacks,
in pages of about 64 KB. Received creations are stored (at most 2,000 of each
kind from other people) and passed on, so they reach newcomers after the maker
has left. Main Brain creations go to everyone; a project's only to its members.
A placed Lab piece that arrives before its creation is raised once that lands.

## Hard rules

- **Periodic guardrail** — every constituent symbol MUST live in
  `SHELL_DEFS ∪ INNER_SYMBOLS`. Both `moleculeCatalog` and
  `prefabHouseCatalog` validate at registration time.
- **Single physics** — only `src/lib/remix/labField.ts` constructs or
  ticks a `Field`. UI components never import `field.ts` directly.
- **No `<form>`** — wrappers use `role="form"`, every button is
  `type="button"`.
- **Mint flow** — disables the Mint button while encrypting and obeys
  the project's 20 MB upload limit.
- **Hydrogen rule** — editing an `H` atom triggers a global re-pin pass
  before the next tick (mirrors the elements pin contract).

## Builder Bar entry

`BrainBuilderBar.tsx` shows a `FlaskConical` button labelled
“Enter the Lab”. Click → `navigate('/remix')`. Builder Mode state is
preserved on return (it's just a route change).

## Scaffold shipped

- Route + page (`src/pages/Remix.tsx`).
- Tabs: `LabTab`, `BrainsTab`, `AssetsTab`.
- `VectorCanvas` (HTML5 Canvas, pressure-aware strokes).
- `ElementPicker` over `moleculeCatalog.searchPeriodic`.
- `labField` singleton seam (lazy `Field`, stats subscribe, reset).
- `prefabHouseCatalog.registerCustomPrefab` runtime overlay.
- `BrainBuilderBar` Lab entry button.

## Follow-up (not in this scaffold)

- 4 Hz tick scheduler driving `step(field)` with temperature/external
  field controls.
- `seedFromStrokes` + `UqrcLabRender` projection (`commutator`-driven
  bond thickness, `curvatureMap` heatmap).
- `formulaParser` for ad-hoc `C6H12O6`-style entries with valence /
  closure assessment.
- `assetMint` + `assetStore`, IndexedDB-backed (throttled 2.5 m writes).
- Synapse memory key `molecule:<id>` writing into `synapseLayer`.
- Brains tab listing + clone-into-new-project flow.