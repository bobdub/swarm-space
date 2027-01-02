/** SWARM learning and participation milestones, not self-care, identity proofs, scores or currency. */
export type PathId = 'learning' | 'community' | 'creation' | 'stewardship';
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
export const PATHS: readonly { id: PathId; title: string; subtitle: string; description: string; welcome: string }[] = [
  { id: 'learning', title: 'The Curious Lantern', subtitle: 'Learn the mesh', description: 'Follow the light into the machinery of SWARM. Learn how its nodes, keys and pages work.', welcome: 'The map is not finished. Explore an unfamiliar SWARM feature, or help another member learn one.' },
  { id: 'community', title: 'The Listening Hive', subtitle: 'Community', description: 'Make the network a place where people exchange knowledge, kindness and ideas.', welcome: 'The hive is built by many hands. Welcome a member, answer a question or introduce collaborators, with consent.' },
  { id: 'creation', title: 'The Wild Voice', subtitle: 'Create and collaborate', description: 'Leave something of your own in the Imaginarium. Make, experiment and work with others.', welcome: 'There is always another story to tell. Start a SWARM project, post an illustration, or build something with a fellow creator.' },
  { id: 'stewardship', title: 'The Living Thread', subtitle: 'Stewardship', description: 'Keep a good idea alive through practice, collaboration and care for what the network holds.', welcome: 'The thread keeps going. Return to a SWARM project, preserve a page or take part in a community activity.' },
];
export const PATH_BADGES: readonly PathBadge[] = [
  { id: 'first-steps', path: 'learning', title: 'The First Keyhole', step: 'Find your profile and the Node Dashboard. Learn how your node connects to another member.', next: 'Try connecting with a friend, if you both want to.',
    question: { prompt: 'What does a node do in SWARM?', answers: ['Makes every member share a password', 'Connects your device to the mesh and exchanges records with peers', 'Automatically proves that you are human'], correct: 1, explanation: 'The mesh connects nodes. Control of a node is not proof of humanity.' } },
  { id: 'mesh-explorer', path: 'learning', title: 'Threadwalker', step: 'Open the Node Dashboard and make a successful peer connection.', next: 'Try opening a public page or ask a peer about their experience.', achievement: 'achv-mesh-runner' },
  { id: 'safe-keeper', path: 'learning', title: 'Keeper of the Hidden Key', step: 'Read the recovery options in Settings. Learn the difference between a recovery phrase and a public receiving address.', next: 'Review your recovery choices privately; never share your password or recovery phrase.',
    question: { prompt: 'What can you safely give to another member who wants to send you something?', answers: ['Your recovery phrase', 'Your private signing key', 'Your public receiving address'], correct: 2, explanation: 'A receiving address is intended for sharing; recovery secrets are not.' } },
  { id: 'site-builder', path: 'learning', title: 'Window into the Wyrd', step: 'Open the SWARM site editor, make a small draft, and preview it. Publishing is optional.', next: 'Try another page, or ask a member to give feedback.',
    question: { prompt: 'When you preview a draft, is it automatically published to everyone?', answers: ['No. Publishing is a separate choice.', 'Yes, every preview publishes it', 'Only if you open the Node Dashboard'], correct: 0, explanation: 'Previewing a draft gives you a chance to check it before choosing to publish.' } },
  { id: 'good-neighbour', path: 'community', title: 'A Light Left Burning', step: 'Welcome a SWARM member without expecting a reward. Answer a question about the system or invite them into a public conversation if they wish.', next: 'Make an introduction when another new member arrives, without pressuring anyone.' },
  { id: 'helping-hand', path: 'community', title: 'Honeyhand', step: 'Offer practical help with a SWARM feature, a page or a project to another member who wants it. Accept their answer, including no.', next: 'Ask what would actually make their use of SWARM easier.' },
  { id: 'mentor', path: 'community', title: 'Pass the Ember', step: 'Teach a SWARM skill to someone else, letting them try it for themselves. Ask what they would like to learn next.', next: 'Invite them to share something they have discovered about SWARM, too.' },
  { id: 'bridge-builder', path: 'community', title: 'Weaver Between Worlds', step: 'With their consent, introduce SWARM members who share a creative interest, connect two projects, or facilitate a respectful community discussion.', next: 'Celebrate what the collaborators create without taking credit for their work.' },
  { id: 'first-voice', path: 'creation', title: 'The First Hum', step: 'Publish your first SWARM post, sharing a thought, question, artwork or creative discovery.', next: 'Explore another creator’s work and share a considered response.', achievement: 'achv-first-transmission' },
  { id: 'new-horizons', path: 'creation', title: 'Worldseed', step: 'Create your first SWARM project. Give it a clear purpose and invite collaborators only if you wish.', next: 'Add a useful update or a resource to the project.', achievement: 'achv-project-architect' },
  { id: 'courage-to-create', path: 'creation', title: 'The Spark That Sang', step: 'Make a new picture, poem, game, story or page using SWARM. Preview it or choose to share it with the community.', next: 'Try a variation, or learn how another SWARM creator approaches their work.' },
  { id: 'ink-in-weave', path: 'creation', title: 'Ink in the Weave', step: 'With a collaborator’s permission, contribute a useful idea, edit, asset or review to a SWARM project or page.', next: 'Give credit to your collaborator and agree what the next contribution might be.' },
  { id: 'small-steps', path: 'stewardship', title: 'A Seed Through Stone', step: 'Choose a SWARM feature you have not used before. Learn its controls and complete one real action with it.', next: 'Share what you learned, or try a different feature.' },
  { id: 'promise-kept', path: 'stewardship', title: 'The Quiet Vow', step: 'Choose a useful SWARM contribution, such as updating a project you own, and continue improving it over several visits.', next: 'Review your project and choose another meaningful improvement.', achievement: 'achv-project-steward' },
  { id: 'returning-traveller', path: 'stewardship', title: 'The Returning Thread', step: 'Return to a SWARM project, page or community activity after time away and contribute a new update, comment or idea.', next: 'Keep an interesting project alive whenever you have something to add.' },
  { id: 'keeper-of-flame', path: 'stewardship', title: 'Keeper of the Flame', step: 'Pin a public SWARM site you wish to preserve, or keep and share an authorised resource through the mesh. Respect the creator’s choices.', next: 'Check whether the site or resource is still available and share its address with someone who wants it.' },
];
export const badgeById = (id: string) => PATH_BADGES.find(badge => badge.id === id);
export const correctAnswer = (badge: PathBadge, answer: number) => badge.question?.correct === answer;

export const nextBadge = (path: PathId, earned: ReadonlySet<string>) =>
  PATH_BADGES.find(badge => badge.path === path && !earned.has(badge.id));

/** Names only, after an explicit user chooses to copy them. No automatic sharing. */
export function shareableBadgeNames(earned: ReadonlySet<string>): string[] {
  return PATH_BADGES.filter(b => earned.has(b.id)).map(b => b.title);
}
