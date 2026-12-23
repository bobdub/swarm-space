# World clock and calendar

Everyone in the world shares one time and date. Read them on the clock in the bar (back wall, east corner) or
on The Raven's bridge (beside the door to the galley).

## The calendar

| Unit | Length | Real time |
| --- | --- | --- |
| Minute | 60 game seconds | about 8.6 s |
| Hour | 60 minutes | about 8 min 34 s |
| Day | 24 hours | about 3 h 26 min |
| Month | 28 days, one lunar cycle | 4 days |
| Year | 13 months and Year Day, 365 days | about 52.14 days |

- **Hours are the village's.** 12:00 is noon over the village and the date changes at its midnight. These are
  the hours the villagers and The Raven's timetable keep. The shared epoch (1 January 2026, 00:00 UTC) falls at
  11:40 on Year 1, Month 1, Day 1. Elsewhere on the planet the sun stands at another height, but the clock
  still shows village time, so two people can agree on when to meet.
- **Year Day** is day 365. It belongs to no month.
- **The Moon** on the clock is the one in the sky. Within a year each phase keeps its day of the month. Year Day
  moves the phases one day earlier every year, so they are never worked out from the date.

## How it is built

- `src/lib/time/worldClock.ts`: `getWorldClock(seconds)`, a pure reading of `getEarthPoseTime()`. Nothing is
  stored or sent. Use it for anything that shows a time or date.
- `src/components/brain/WorldClockFace.tsx`: the plate both places hang. It redraws one small canvas when the
  game minute has changed, and only while it is in the camera's view.
- A device whose clock is wrong and has not yet been corrected by the network shows the wrong time, as its sky does.
