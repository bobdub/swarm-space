# Night-sky constellations

Four original constellations hang in the Brain's night sky: **the Cat**, **the Dragon**, **the Pirate Ship** and **the Flask**.

![The four star charts in the bar](star-charts.png)

| Figure | Brightest star | Right ascension | Declination |
| --- | --- | --- | --- |
| The Cat | the Cat's Eye | 20° | +8° |
| The Dragon | the Dragon's Crown | 110° | −6° |
| The Pirate Ship | the Lookout (main top) | 200° | +10° |
| The Flask | the Spark (escaping bubble) | 290° | −10° |

## How it works

- Charts live in `src/lib/brain/constellations.ts`: stars in degrees on a flat chart (y toward the north celestial pole; x is the viewer's right when facing the figure from the ground), pinned to a fixed world direction like the background stars in `galaxy.ts`.
- Earth spins under them on the shared pose clock (`getEarthPoseTime`), so every peer sees each figure rise and set at the same moment. Nothing reads a frame counter or `Date.now()`.
- They sit near the celestial equator a quarter turn apart, so at least two are up on any night of the year.
- `src/components/brain/Constellations.tsx` draws the stars only, with one draw call baked once at mount, inside the Brain scene's render loop. There are no figure lines in the sky, and the figures' stars are only a little brighter than the background stars (2.6–4.2 px against 1–2.6 px): finding them is the game. Opacity comes from `skyCadenceAt(...).starOpacity`, the same value as the background stars.
- The twinkle runs on the shared clock folded into a 600 s period (`twinkleTime`), so peers twinkle together and float32 precision holds.

## Star hunt

The game behind the constellations (`src/lib/brain/starHunt.ts`, state in `starHuntStore.ts`).

1. **Read the charts.** Four star charts hang in a 2 × 2 grid on the west wall inside The Green Cat & Red Dragon, to the left of the dartboard (`StarChartBoard.tsx`): the Cat and the Dragon on top, the Pirate Ship and the Flask below. Each shows its figure with its lines in crisp, small stars (no compass letters), plus two lines about tonight worked out from the figure's real path across the village's sky:
   - where and when it stands highest, such as "High in the south after midnight" or "Halfway up in the south-east before dawn";
   - how it moves, such as "Up in the east at dusk, still up in the south-west at dawn" or "Rises in the east after midnight, still up in the south-east at dawn".
   A figure that is not up after dark says "Up only by day this season" and "Back after dark in about N nights", counted by scanning the coming nights (`nightsUntilUp`). The sky turns slowly with the game year (365 game days), so a figure that is down stays down for weeks of game nights.
2. **Go outside after dark.** A figure counts as up tonight if it stands at least 10° high (the find limit) after dark from the village for about a game hour. The night is sampled every half game hour between the stars coming out and fading (`skyCadenceAt().starOpacity` ≥ 0.45). "At dusk", "in the evening", "around midnight", "after midnight" and "before dawn" split that dark window into fifths; directions are true compass points, the same north as the compass and mini-map. Hints come from the shared clock, so every peer reads the same charts, and nights run noon to noon at the village, so a hint never changes in the dark.
3. **Log it.** Outside after dark, click or tap the figure in the sky. A click counts when it lands on the figure: no farther from the figure's centre than its outermost star, plus 3° of slack (`figureAtDirection`), and the figure's centre stands at least 10° above the horizon; otherwise a short note says why (too low, or already logged tonight). Indoors, in daylight or on a wall of The Raven a click does nothing (`skyBlockers.ts`; her windows are open to the sky), nor does one on the ground or on a planet or moon in the sky, whichever world you stand on (`isGroundThatWay`), and a click on empty sky at most says there's no constellation there, so it never gives away where a figure is. A press that moves more than 8 px or lasts over 0.6 s is a look-drag, not a click. Holding your gaze within 7° of any unfound figure for 2.2 s also logs it (the hold ring only appears after 0.8 s already on target). The star log (the sparkle button at the top right, or **L**) no longer has buttons; it shows each figure's shape and tonight's hint.
4. **Star log.** Each figure is logged once per night, for the account (`localStorage`, `brain.starHunt.v1:<user id>`; guests use the plain key). A member's own devices share it: the earliest first night, the latest last one and the larger count. The log lists all four figures with their shape, tonight's hint and how many nights you have logged them; each chart in the bar shows whether its figure is in your log. Logging all four makes you a Star Navigator.

![Tonight's hints on the four charts](star-chart-hints.png)

![The star log](star-log.png)

The difficulty dials are the constants at the top of `starHunt.ts` and the point size and alpha in `Constellations.tsx`.
