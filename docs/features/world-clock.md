# World clock and calendar

Everyone in the world shares one time and date. Read them on the clock in the bar (back wall, east corner) or
on The Raven's bridge (beside the door to the galley). **Your local time**, the button under the clock in the bar,
shows the time where you live, with the next moments of the Quantum Quiz.

## The calendar

| Unit | Length | Real time |
| --- | --- | --- |
| Minute | 60 game seconds | about 8.6 s |
| Hour | 60 minutes | about 8 min 34 s |
| Day | 24 hours | about 3 h 26 min |
| Month | 28 days | 4 days |
| Year | 13 months and Year Day, 365 days | about 52.14 days |

- **Hours are the village's.** 12:00 is noon over the village, to within ten minutes as on the real Earth, and the date changes at its midnight. These are
  the hours the villagers and The Raven's timetable keep. The shared epoch (1 January 2026, 00:00 UTC) falls at
  11:40 on 1 Felis, Year 1. Elsewhere on the planet the sun stands at another height, but the clock
  still shows village time, so two people can agree on when to meet.
- **Year Day** is day 365. It belongs to no month.
- **The Moon** on the clock is the one in the sky. Gravity takes it from new Moon to new Moon in 3.29 days, whatever
  the month, so its phase is never worked out from the date.

## The months

| | Month | Stands for | Picture |
| --- | --- | --- | --- |
| 1 | Felis | The Cat: curiosity and independence | A green cat |
| 2 | Drakon | The Dragon: strength and power | A red dragon |
| 3 | Phialis | The Flask: creation, knowledge and alchemy | A flask |
| 4 | Corsair | The Pirate Ship: exploration and adventure | A pirate ship |
| 5 | Mortis | Death: endings and transformation | Death with a scythe |
| 6 | Olympis | Zeus: authority, thunder and divinity | A volcano |
| 7 | Faelune | The Fairy: magic and nature | A fairy |
| 8 | Aetheris | The heavens: the unknown and the cosmos | The Milky Way, with Infinity at its heart |
| 9 | Noctara | The night: darkness and mystery | The Dragon constellation, as on the chart in the bar |
| 10 | Solvaris | The Sun: light and life | The Sun |
| 11 | Lunaris | The Moon: cycles and change | The Moon |
| 12 | Eternis | Eternity: timelessness | A brain |
| 13 | Vesperis | Twilight: transitions and the boundary between worlds | A sunset |

The crew of The Raven keep a calendar of the whole year in the galley (`docs/features/the-raven.md`), which shows
the pictures (`src/components/brain/raven/ship/monthArt.ts`).

## How it is built

- `src/lib/time/worldClock.ts`: `getWorldClock(seconds)`, a pure reading of `getEarthPoseTime()`. Nothing is
  stored or sent. Use it for anything that shows a time or date.
- `src/components/brain/WorldClockFace.tsx`: the plate both places hang. It redraws one small canvas when the
  game minute has changed, and only while it is in the camera's view.
- `src/components/brain/LocalTimeButton.tsx`: the button under the bar's clock. It reads the device's time zone and sends it nowhere.
- A device whose clock is wrong and has not yet been corrected by the network shows the wrong time, as its sky does.
