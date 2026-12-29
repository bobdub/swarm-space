import cargoDropCover from '@/assets/arcade/cargo-drop.webp';
import honeyChaseCover from '@/assets/arcade/honey-chase.webp';
import ravenPinballCover from '@/assets/arcade/raven-pinball.webp';

/** The games in the house's own machines, in the first places. Ours, always here, and one coin a game. */
export interface HouseGame {
  id: string;
  title: string;
  blurb: string;
  cover: string;
  machine: 'bee' | 'cargo' | 'pinball';
  load: () => Promise<string>;
}

export const HOUSE_GAMES: readonly HouseGame[] = [
  {
    id: 'honey-chase', title: 'Honey Chase', cover: honeyChaseCover, machine: 'bee',
    blurb: 'You are a bee loose in the comb. Gather every drop of nectar before the wasps catch you, and sip royal jelly to turn the chase around. Arrow keys or WASD. By touch: the stick under the maze, or swipe.',
    load: () => import('./honeyChase').then((m) => m.html),
  },
  {
    id: 'cargo-drop', title: 'Cargo Drop', cover: cargoDropCover, machine: 'cargo',
    blurb: 'Falling crates, one hold. Turn them, fit them, and fill a deck from side to side to ship it. Arrow keys move and turn, Space drops. By touch: the buttons under the hold, or drag to move, tap to turn and flick down to drop.',
    load: () => import('./cargoDrop').then((m) => m.html),
  },
  {
    id: 'raven-pinball', title: 'Raven Pinball', cover: ravenPinballCover, machine: 'pinball',
    blurb: 'Three balls on a night at sea. Light the letters of RAVEN for an extra ball, and the three stars to multiply your score. Left and right arrows flip, hold Space to launch. By touch: the buttons under the table, or press either side of it.',
    load: () => import('./ravenPinball').then((m) => m.html),
  },
];
export const houseGame = (id: string): HouseGame | undefined => HOUSE_GAMES.find((game) => game.id === id);
