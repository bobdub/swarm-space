# Villagers' lives

What the villagers do depends on the Performance pick (Builder Panel → Options → Performance).

| Pick | Where they work | How they live |
| --- | --- | --- |
| Light | Plain spots round the village | Every day starts afresh, with a rota for the bar |
| Base | Real water and real trees | As on Light |
| Game | Real water and real trees | Lives that carry on and change |

## Who lives in the village (every pick)

- **Everyone sees the same villagers and the same huts.** Births, deaths and home plots come from
  the shared clock, so nothing has to be sent and players agree even before they connect.
- **The eight founders stay for good.** The bar and the Trading Stand count on them.
- **One child is born each day,** a little after midnight UTC, to two grown villagers who aren't
  close kin. Its hut is finished within the hour, and it is grown after about three days.
- **A life lasts 14 to 17 days.** Then the hut comes down and its plot is free for somebody else.
  So the village gains a hut a day until about 24 stand, and then renews itself.
- Until December 2026 every device had births and deaths of its own. Those villagers are not
  shown any more. The old save is left where it was; only what the founders had gathered is read.
- What a villager has gathered, its tools and how well it knows you are still kept per device.

## Real destinations (Base and Game)

- **Water and fishing:** the sea at the low-water line, so there is water at any tide, or the
  pond's edge. **Wood:** the trunk of a wild tree. **Rock, grass and clay** were real already.
- Each villager uses one of the four nearest its home. The search covers 90 m round the village
  and widens only if it finds nothing.
- It says "on my way to…" until it stands there, and only then works and brings something home.
- A tree a player has felled gives nothing until it grows back.
- Hunting grounds are still plain spots: there is no animal standing there.

## Lives that carry on (Game)

- **Health, sleep debt and food at home** join thirst, hunger and tiredness, and nothing is reset
  at midnight. Going hungry, thirsty or without sleep wears health down. Poor health means less
  work done and no evenings out.
- **Needs first, then work, then play.** The counter, gaming table, arcade, film and village
  circle are choices. A starving or exhausted villager goes home; a lively one stays late.
- **Sleep drifts.** Late nights move a villager's bedtime later, early work moves it earlier.
  There is no cap, so some become night owls.
- **Nobody is made bartender.** The founder most drawn to the bar and fit for it offers each
  evening. Serving makes the draw stronger. After several evenings running, or when worn out,
  another stands in. A bartender still steps out to eat, drink or sleep.
- Talk to a villager to read its health, its usual sleep and any tips.

## Money at the bar (Game)

- **Players:** 2% of a drink goes to the bartender, if one is standing at the counter. The menu
  price is the same and the rest goes to the Market Vault. With nobody there, there is no tip.
- **Villagers** share one chest, so they don't tip each other. They pay 2% less for drinks and
  arcade games while one of them serves.
- **The tab stays open until six in the morning,** village time, with last orders at five. Each of
  drinks, a round and arcade games is still bought at most once a night.
- A tip is a signed ledger transfer into the village chest, marked with the bartender's name.

## What agrees between devices

Lives are worked out from names, personalities and the shared clock, so two players on Game see
the same villagers, histories and bartender with nothing sent. Players on different picks can see
a villager in different places. What the village's Trading Stand sells always follows the Light
day, because every peer has to count the same goods.

The history is worked out again each time the app opens. That takes about a quarter of a
millisecond for each village day (seven a real day).

| What | Where |
| --- | --- |
| Who lives here, births and home plots | `src/lib/brain/npc/villageRoster.ts` |
| Real water and trees | `src/lib/brain/npc/villageFeatures.ts` |
| Needs, health, drift, who keeps the bar | `src/lib/brain/npc/villageLife.ts` |
| Where everyone is on each pick | `src/lib/brain/npc/villageSchedule.ts` |
| Tips and the discount | `src/lib/pub/bartenderTip.ts`, `src/lib/world/tradingStand/villageTab.ts` |
