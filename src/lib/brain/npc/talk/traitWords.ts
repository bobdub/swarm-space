/** traitWords — words each side of a villager's character is drawn to. */
import type { PersonalitySeed } from '../npcTypes';

const TRAIT_WORDS: Record<keyof PersonalitySeed, readonly string[]> = {
  curiosity: ['why', 'wonder', 'question', 'questions', 'discover', 'learn', 'learning', 'curious', 'explore', 'new'],
  empathy: ['care', 'kind', 'kindness', 'feel', 'feeling', 'listen', 'help', 'gentle', 'heart'],
  riskTolerance: ['dare', 'storm', 'wild', 'dragon', 'dragons', 'danger', 'brave', 'adventure', 'shark'],
  inventiveHarmony: ['make', 'making', 'build', 'create', 'creating', 'craft', 'music', 'song', 'art', 'idea', 'ideas'],
  relationalWarmth: ['together', 'friend', 'friends', 'home', 'love', 'welcome', 'share', 'family', 'people'],
};
const TRAITS = Object.keys(TRAIT_WORDS) as Array<keyof PersonalitySeed>;

export const wordsIn = (text: string): string[] => text.toLowerCase().match(/\p{L}+/gu) ?? [];

/** How much a character is drawn to these words, 0 to 1. */
export function likingFor(seed: PersonalitySeed, words: readonly string[]): number {
  const sum = TRAITS.reduce((s, t) => s + (words.some((w) => TRAIT_WORDS[t].includes(w)) ? seed[t] : 0), 0);
  return Math.max(0, Math.tanh(sum));
}
