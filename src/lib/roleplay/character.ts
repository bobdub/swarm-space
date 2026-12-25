/** Characters: the style, name and ten skill points a player enters the game with. A Dragon Master has no skills to spend. */

export const STYLES = {
  ninja: { label: 'Ninja', color: '#fb5a6f' },
  pirate: { label: 'Pirate', color: '#f5a524' },
  wizard: { label: 'Wizard', color: '#a98bff' },
  knight: { label: 'Knight', color: '#62b0ff' },
  hacker: { label: 'Hacker', color: '#4ade80' },
  cat: { label: 'Cat', color: '#f9a8d4' },
  dragonmaster: { label: 'Dragon Master', color: '#ffd84d' },
} as const;
export type StyleId = keyof typeof STYLES;
export const STYLE_IDS = Object.keys(STYLES) as StyleId[];

/** The style that takes the Dragon Master's seat on entering. */
export const DM_STYLE: StyleId = 'dragonmaster';

export const SKILLS = ['charisma', 'strength', 'stealth', 'perception', 'agility', 'magic'] as const;
export type Skill = (typeof SKILLS)[number];
export type SkillPoints = Record<Skill, number>;

export const TOTAL_POINTS = 10;
/** As long as a guest name may be. */
export const MAX_NAME_LENGTH = 32;

export interface Character {
  name: string;
  style: StyleId;
  skills: SkillPoints;
}

export const noSkills = (): SkillPoints =>
  ({ charisma: 0, strength: 0, stealth: 0, perception: 0, agility: 0, magic: 0 });

export const pointsLeft = (skills: SkillPoints): number =>
  TOTAL_POINTS - SKILLS.reduce((sum, skill) => sum + skills[skill], 0);

export const cleanName = (raw: string): string => raw.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);

/** Read a character from storage or another player, or null when it breaks the rules. */
export function readCharacter(raw: unknown): Character | null {
  if (!raw || typeof raw !== 'object') return null;
  const { name, style, skills } = raw as Record<string, unknown>;
  const clean = typeof name === 'string' ? cleanName(name) : '';
  if (!clean || !STYLE_IDS.includes(style as StyleId) || (style !== DM_STYLE && (!skills || typeof skills !== 'object'))) return null;
  if (style === DM_STYLE) return { name: clean, style: DM_STYLE, skills: noSkills() };
  const points = noSkills();
  for (const skill of SKILLS) {
    const value = (skills as Record<string, unknown>)[skill];
    if (!Number.isInteger(value) || (value as number) < 0) return null;
    points[skill] = value as number;
  }
  return pointsLeft(points) === 0 ? { name: clean, style: style as StyleId, skills: points } : null;
}
