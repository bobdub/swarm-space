# Browser Guardrails and the Auto-test

Settings → Account → Browser Guardrails decides in which order the app's
background work starts, and lets it wait while the browser is busy. The code is
in `src/lib/guardrails/`.

## What runs, and when

- **Browser health** (`browserHealth.ts`) is a score from 0 to 1 made of frame
  rate, long tasks, timer delay and memory, read once a second. Nothing that
  can wait starts before the first real reading.
- **The loading chain** (`chainRunner.ts`) starts seven points in the person's
  order. *Local first* and *Mesh / P2P sync* are pinned: they always start
  first and never wait, because without them a visitor finds nobody. Settings
  shows the same order the runner uses (`effectiveChainOrder`).
- With **Adaptive pausing** on, every other point waits until health reaches
  its threshold and holds there for 2.5 seconds.
- Each point starts once per page load (`runPoint`), whoever asks first.

## The Brain

The Brain's placed pieces and NPC village wait for the *Brain game functions*
point to have its turn, and then for the browser to be healthy enough
(`sceneGate.ts`). While the Brain's own render governor reports strained
frames, the score asked for is 0.15 higher, for the chain's own start of that
work too (`neededQ.ts`), so the two health systems agree.

The wait ends after 20 seconds at most, so that a slow computer still gets its
world. Preloading Explore has no such limit: it happens only once the browser
is calm, and otherwise the page loads when it is opened.

The ground, sky, player and mesh are not held back.

## The Auto-test

Five loads run one after another, with a pause for the browser to settle:

1. a small spinning globe while the mesh runs,
2. the Meeting and Roleplay pages,
3. Explore, with the posts and projects saved on the device,
4. the Brain's ground, sea, sky and plants, drawn at the window's real size,
5. placed pieces and the villagers.

For each, the card shows the longest freeze, the lowest frame rate, the worst
timer delay, memory (where the browser reports it), and the time from the worst
second to the first good one. A stage is **Moderate** from a freeze of about
200 ms or a health drop of 0.15, and **Heavy** from about 480 ms or 0.36.

The result suggests an order and thresholds (`autoTestPreset.ts`). A threshold
always stays 0.15 below the browser's own resting score, or the point might
never start. Nothing changes until *Apply recommended* is pressed; it is saved
on the device and takes effect on the next reload.

## Limits

- Work the tab has already done costs little the second time. Reload before
  testing for the most honest reading; the card says when pages were already
  loaded or the mesh was already running.
- The test does not draw buildings, the bar or other players, and with nobody
  connected it cannot measure updates coming in from peers.
- A hidden tab draws no frames, so the test stops when its tab is hidden.
