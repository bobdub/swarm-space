/**
 * emberPaintings — the art on the walls of Ember's Brew: 42 new pictures in oil, watercolour, stained glass, woodcut
 * and etching, each worked from the picture MindsGaming put with a poem on Wattpad. bobdub asked for them (31 December
 * 2026). The credit goes to MindsGaming: always show the poem's name and theirs with a picture. A house's pictures
 * share one sheet (`assets/embers/<house>.webp`), and `rect` is the picture's place on it in pixels: x, y from the
 * top, width, height. Where they hang is in `emberPictures.ts`.
 */
export interface EmberPainting {
  /** The poem or chapter, and its book. */
  title: string;
  book: string;
  medium: 'Oil' | 'Watercolour' | 'Stained glass' | 'Woodcut' | 'Etching';
  /** Its page on Wattpad, after the host. */
  page: string;
  rect: readonly [number, number, number, number];
}

/** Each house's sheet, in pixels. */
export const PAINTING_SHEETS: Readonly<Record<string, readonly [number, number]>> = {
  'bar-floor': [512, 1738],
  'jill-house': [1032, 1381],
  'farm-house': [1032, 1239],
  'sue-hut': [512, 1901],
  'sue-shed': [512, 512],
  'mansion-floor': [1552, 1695],
  'well-barn': [864, 512],
  'cane-cottage': [512, 1901],
  'poe-cabin': [1387, 861],
};

const PAINTINGS = {
  'thirsty-friend': { title: "A Thirsty Friend", book: "Embers Brew", medium: 'Oil', page: '1476485430-embers-brew-a-thirsty-friend', rect: [0, 1364, 512, 374] },
  'best-sandwich': { title: "The Best Sandwich Ever", book: "Embers Brew", medium: 'Watercolour', page: '1477135110-embers-brew-the-best-sandwich-ever', rect: [0, 0, 512, 476] },
  'bar-joke': { title: "My Only Bar Joke", book: "The Ashes of Tales & Poems", medium: 'Woodcut', page: '1652307058-the-ashes-of-tales-poems-my-only-bar-joke', rect: [0, 946, 512, 410] },
  'the-table': { title: "The Table", book: "The Ashes of Tales & Poems", medium: 'Oil', page: '1646156680-the-ashes-of-tales-poems-the-table', rect: [0, 484, 512, 454] },
  'not-a-dry-well': { title: "Not A Dry Well", book: "Embers Adventures", medium: 'Oil', page: '1532084901-embers-adventures-not-a-dry-well', rect: [0, 1040, 512, 341] },
  'suns-song': { title: "A Suns Song", book: "Embers Ashes", medium: 'Watercolour', page: '1507377431-embers-ashes-a-suns-song', rect: [0, 0, 466, 512] },
  'pumpkin-pie': { title: "Pumpkin Pie Mash", book: "Embers Adventures", medium: 'Woodcut', page: '1567542874-embers-adventures-pumpkin-pie-mash', rect: [474, 0, 402, 512] },
  'alerting-the-town': { title: "Alerting The Town", book: "Embers Adventures", medium: 'Oil', page: '1597624991-embers-adventures-alerting-the-town', rect: [520, 1040, 512, 341] },
  'essence-of-magic': { title: "The Essence of Magic", book: "Embers Adventures", medium: 'Oil', page: '1524517754-embers-adventures-the-essence-of-magic', rect: [0, 520, 512, 512] },
  'first-quest': { title: "The First Quest", book: "Embers Adventures", medium: 'Etching', page: '1530322675-embers-adventures-the-first-quest', rect: [520, 520, 512, 512] },
  'four-or-five': { title: "Four or Five?", book: "Embers Adventures", medium: 'Oil', page: '1501416277-embers-adventures-four-or-five', rect: [0, 946, 512, 293] },
  'scarecrow-knows': { title: "The Scarecrow Knows Well", book: "Embers Relics", medium: 'Oil', page: '1536121143-embers-relics-the-scarecrow-knows-well', rect: [0, 520, 512, 418] },
  'blueberry-rasp': { title: "Blueberry Rasp", book: "Embers Relics", medium: 'Oil', page: '1650624846-embers-relics-blueberry-rasp', rect: [520, 520, 512, 341] },
  'chicken-has-to-eat': { title: "A chicken has to eat", book: "Embers Brew", medium: 'Woodcut', page: '1477308015-embers-brew-a-chicken-has-to-eat', rect: [0, 0, 512, 512] },
  'mountains-hill': { title: "The Mountains Hill", book: "Embers Brew", medium: 'Watercolour', page: '1489870961-embers-brew-the-mountains-hill', rect: [520, 946, 512, 293] },
  'spit-in-the-grass': { title: "Don't Spit In The Grass", book: "Embers Adventures", medium: 'Oil', page: '1527101557-embers-adventures-don%27t-spit-in-the-grass', rect: [520, 0, 512, 512] },
  'blueberry-bow': { title: "The Blueberry Bow", book: "Embers Adventures", medium: 'Oil', page: '1614478742-embers-adventures-the-blueberry-bow', rect: [0, 1560, 512, 341] },
  'perfect-backpack': { title: "A Perfect Backpack", book: "Embers Relics", medium: 'Etching', page: '1548945618-embers-relics-a-perfect-backpack', rect: [0, 0, 512, 512] },
  'blueberry-crafting': { title: "Crafting Blueberry Bows", book: "Embers Relics", medium: 'Stained glass', page: '1535848547-embers-relics-crafting-blueberry-bows', rect: [0, 520, 512, 512] },
  'let-it-snow': { title: "Let It Snow", book: "Embers Adventures", medium: 'Oil', page: '1502708361-embers-adventures-let-it-snow', rect: [0, 1040, 344, 512] },
  'arrival-of-magic': { title: "The Arrival of Magic", book: "Embers Adventures", medium: 'Stained glass', page: '1522010924-embers-adventures-the-arrival-of-magic', rect: [0, 0, 512, 512] },
  'watchful-throne': { title: "A Watchful Throne", book: "Embers Relics", medium: 'Etching', page: '1545796258-embers-relics-a-watchful-throne', rect: [1040, 520, 512, 425] },
  'yellow-bricks': { title: "Yellow Bricks", book: "Embers Relics", medium: 'Oil', page: '1636140522-embers-relics-yellow-bricks', rect: [0, 0, 482, 512] },
  'eon-death-rested': { title: "The Eon Death Rested", book: "The Ashes of Tales & Poems", medium: 'Oil', page: '1646267175-the-ashes-of-tales-poems-the-eon-death-rested', rect: [0, 1416, 512, 279] },
  'mason-jars': { title: "Mason Jars", book: "Embers Relics", medium: 'Oil', page: '1656926524-embers-relics-mason-jars', rect: [490, 0, 512, 512] },
  'fears-plug': { title: "Fears Plug", book: "Embers Relics", medium: 'Oil', page: '1652842253-embers-relics-fears-plug', rect: [520, 1040, 512, 344] },
  'cliffs-edge': { title: "Cliff's Edge", book: "Embers Adventures", medium: 'Oil', page: '1515628591-embers-adventures-cliff%27s-edge', rect: [1040, 1040, 512, 293] },
  'mended-sword': { title: "The Mended Sword", book: "Embers Brew", medium: 'Woodcut', page: '1476490355-embers-brew-the-mended-sword', rect: [1010, 0, 512, 512] },
  'never-ending': { title: "Never Ending Stories", book: "Embers Ashes", medium: 'Oil', page: '1568616300-embers-ashes-never-ending-stories', rect: [0, 1040, 512, 368] },
  'untold-story': { title: "The Untold Story", book: "Embers Adventures", medium: 'Stained glass', page: '1511746345-embers-adventures-the-untold-story', rect: [0, 520, 512, 512] },
  'start-of-the-story': { title: "The Start Of The Story", book: "Embers Brew", medium: 'Oil', page: '1476907604-embers-brew-the-start-of-the-story', rect: [520, 520, 512, 512] },
  'tree-of-fruit': { title: "The Tree of Fruit", book: "Embers Relics", medium: 'Stained glass', page: '1653534917-embers-relics-the-tree-of-fruit', rect: [0, 0, 344, 512] },
  'traders-deal': { title: "The Traders Deal", book: "Embers Brew", medium: 'Woodcut', page: '1476226159-embers-brew-the-traders-deal', rect: [352, 0, 512, 512] },
  'watering-hole': { title: "The Watering Hole", book: "Embers Brew", medium: 'Etching', page: '1476229002-embers-brew-the-watering-hole', rect: [0, 0, 512, 512] },
  'known-trail': { title: "The Known Trail", book: "Embers Relics", medium: 'Oil', page: '1638524184-embers-relics-the-known-trail', rect: [0, 1560, 512, 341] },
  'the-egg': { title: "The Travelers Egg", book: "Embers Brew", medium: 'Stained glass', page: '1475818926-embers-brew-the-travelers-egg', rect: [0, 520, 512, 512] },
  'day-fishing': { title: "Just A Day Fishing", book: "Embers Brew", medium: 'Watercolour', page: '1479494054-embers-brew-just-a-day-fishing', rect: [0, 1040, 512, 512] },
  'poetic-variables': { title: "The Poetic Variables", book: "The Ashes of Tales & Poems", medium: 'Oil', page: '1653206677-the-ashes-of-tales-poems-the-poetic-variables', rect: [520, 520, 512, 279] },
  'raven-of-pirates': { title: "A Raven of Pirates", book: "Embers Adventures", medium: 'Oil', page: '1575906285-embers-adventures-a-raven-of-pirates', rect: [0, 520, 512, 341] },
  'the-song': { title: "The Song", book: "Embers Relics", medium: 'Woodcut', page: '1535027738-embers-relics-the-song', rect: [0, 0, 477, 512] },
  'ice-and-fire': { title: "Of Ice and Fire", book: "Embers Relics", medium: 'Oil', page: '1632387729-embers-relics-of-ice-and-fire', rect: [875, 0, 512, 410] },
  'locket-weeps': { title: "A Locket Weeps", book: "The Ashes of Tales & Poems", medium: 'Oil', page: '1661943205-the-ashes-of-tales-poems-a-locket-weeps', rect: [485, 0, 382, 512] },
} satisfies Record<string, EmberPainting>;

export type PaintingId = keyof typeof PAINTINGS;
export const EMBER_PAINTINGS: Readonly<Record<PaintingId, EmberPainting>> = PAINTINGS;
