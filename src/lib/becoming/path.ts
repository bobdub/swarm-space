/** Personal milestones, not identity proofs, scores, or currency. */
export type PathId = 'learning' | 'community' | 'confidence' | 'willpower';
export interface Question {
  readonly prompt: string;
  readonly answers: readonly string[];
  readonly correct: number;
  readonly explanation: string;
}
export interface PathBadge {
  readonly id: string;
  readonly path: PathId;
  readonly title: string;
  readonly step: string;
  readonly next: string;
  readonly question?: Question;
  /** The existing achievement is independent evidence of a recorded action. */
  readonly achievement?: string;
}
export const PATHS: readonly { id: PathId; title: string; description: string; welcome: string }[] = [
  { id: 'learning', title: 'Learning', description: 'Understand the world, then try something for yourself.', welcome: 'There is always something new to learn. Try one small experiment or ask someone to show you.' },
  { id: 'community', title: 'Community', description: 'Make space for others, give help freely and receive it graciously.', welcome: 'Kindness is not a quota. When you have the energy, offer a welcome or ask someone how they are doing.' },
  { id: 'confidence', title: 'Confidence', description: 'Find your voice, at your own pace, with support whenever you need it.', welcome: 'You do not have to prove anything. You can ask a trusted person to sit with you, listen, or help you take your next step.' },
  { id: 'willpower', title: 'Willpower', description: 'Choose a small promise that matters to you; rest and begin again whenever you need.', welcome: 'You can begin again as often as you like. Choose a manageable step, ask for help, or rest today.' },
];
export const PATH_BADGES: readonly PathBadge[] = [
  { id: 'first-steps', path: 'learning', title: 'First Steps', step: 'Find your profile and the Node Dashboard. Learn how your node connects to another member.', next: 'Try connecting with a friend, if you both want to.',
    question: { prompt: 'What does a node do in SWARM?', answers: ['Makes every member share a password', 'Connects your device to the mesh and exchanges records with peers', 'Automatically proves that you are human'], correct: 1, explanation: 'The mesh connects nodes. Control of a node is not proof of humanity.' } },
  { id: 'mesh-explorer', path: 'learning', title: 'Mesh Explorer', step: 'Open the Node Dashboard and make a successful peer connection.', next: 'Try opening a public page or ask a peer about their experience.', achievement: 'achv-mesh-runner' },
  { id: 'safe-keeper', path: 'learning', title: 'Safe Keeper', step: 'Read the recovery options in Settings. Learn the difference between a recovery phrase and a public receiving address.', next: 'Review your recovery choices privately; never share your password or recovery phrase.',
    question: { prompt: 'What can you safely give to another member who wants to send you something?', answers: ['Your recovery phrase', 'Your private signing key', 'Your public receiving address'], correct: 2, explanation: 'A receiving address is intended for sharing; recovery secrets are not.' } },
  { id: 'site-builder', path: 'learning', title: 'Site Builder', step: 'Open the site editor, make a small draft, and preview it. Publishing is optional.', next: 'Try another page, or ask a friend to give feedback.',
    question: { prompt: 'When you preview a draft, is it automatically published to everyone?', answers: ['No. Publishing is a separate choice.', 'Yes, every preview publishes it', 'Only if you open the Node Dashboard'], correct: 0, explanation: 'Previewing a draft gives you a chance to check it before choosing to publish.' } },
  { id: 'good-neighbour', path: 'community', title: 'Good Neighbour', step: 'Welcome someone without expecting a reward. Listen to a question or invite them to join a conversation if they wish.', next: 'Notice who might enjoy a friendly welcome, without pressuring them.' },
  { id: 'helping-hand', path: 'community', title: 'Helping Hand', step: 'Offer practical help to someone who wants it. Accept their answer, including no.', next: 'Ask what kind of help would actually make a difference.' },
  { id: 'mentor', path: 'community', title: 'Mentor', step: 'Help someone learn a skill, letting them try it for themselves and asking what they would like to learn next.', next: 'Make room for them to teach you something, too.' },
  { id: 'bridge-builder', path: 'community', title: 'Bridge Builder', step: 'Make a respectful connection between people or perspectives, with their consent. Celebrate someone else’s contribution.', next: 'Keep listening without making disagreement a competition.' },
  { id: 'first-voice', path: 'confidence', title: 'First Voice', step: 'Make a small contribution in a way that feels comfortable: a question, a comment, a picture, or a conversation with a trusted person.', next: 'Try contributing again, when you feel ready.' },
  { id: 'new-horizons', path: 'confidence', title: 'New Horizons', step: 'Try something unfamiliar, even with a friend beside you. It is enough to have tried.', next: 'Think of one small thing you would like to explore next.' },
  { id: 'courage-to-create', path: 'confidence', title: 'Courage to Create', step: 'Make or practise something that matters to you. You may keep it private or choose to share it.', next: 'Make another small piece, alone or with someone you trust.' },
  { id: 'ask-for-support', path: 'confidence', title: 'Reach Out', step: 'Ask a person you trust for company, encouragement, advice or practical help. Accepting help is a strength.', next: 'Let someone know what kind of support is useful to you.' },
  { id: 'small-steps', path: 'willpower', title: 'Small Steps', step: 'Choose one manageable action for yourself and give it a try. Doing only a part of it counts.', next: 'Choose another step, or pause. You set the pace.' },
  { id: 'promise-kept', path: 'willpower', title: 'Promise Kept', step: 'Keep a realistic promise you chose for yourself, not one someone else imposed.', next: 'Make a new promise only when you are ready.' },
  { id: 'returning-traveller', path: 'willpower', title: 'Returning Traveller', step: 'Return to a meaningful activity after a break, whatever the length of that break.', next: 'Begin where you are today. You have lost nothing by resting.' },
  { id: 'room-to-rest', path: 'willpower', title: 'Room to Rest', step: 'Notice when you need a break, adjust your plan or ask for backup. Honour that decision.', next: 'Return whenever it suits you. The path will still be here.' },
];
export const badgeById = (id: string) => PATH_BADGES.find(badge => badge.id === id);
export const correctAnswer = (badge: PathBadge, answer: number) => badge.question?.correct === answer;

export const nextBadge = (path: PathId, earned: ReadonlySet<string>) =>
  PATH_BADGES.find(badge => badge.path === path && !earned.has(badge.id));

/** Only learning/community badge names, after an explicit user chooses to copy them. */
export function shareableBadgeNames(earned: ReadonlySet<string>): string[] {
  return PATH_BADGES.filter(b => earned.has(b.id) && (b.path === 'learning' || b.path === 'community')).map(b => b.title);
}
