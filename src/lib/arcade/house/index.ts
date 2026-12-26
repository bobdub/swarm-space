import honeyChaseCover from '@/assets/arcade/honey-chase.webp';
import ravenRunCover from '@/assets/arcade/raven-run.webp';

/** The games the house keeps in the first cabinets, so the arcade is never empty. Ours, and always here. */
export interface HouseGame { id: string; title: string; blurb: string; cover: string; load: () => Promise<string> }

export const HOUSE_GAMES: readonly HouseGame[] = [
  {
    id: 'honey-chase', title: 'Honey Chase', cover: honeyChaseCover,
    blurb: 'You are a bee loose in the comb. Gather every drop of nectar before the wasps catch you, and sip royal jelly to turn the chase around. Arrow keys, WASD or swipe.',
    load: () => import('./honeyChase').then((m) => m.html),
  },
  {
    id: 'raven-run', title: 'Raven Run', cover: ravenRunCover,
    blurb: 'Hold to climb, let go to glide. Fly the raven between the towers and pick up coins.',
    load: () => import('./ravenRun').then((m) => m.html),
  },
];
export const houseGame = (id: string): HouseGame | undefined => HOUSE_GAMES.find((game) => game.id === id);
