import { afterEach, beforeEach, expect, it } from 'vitest';
import { forgetVoiceReach, noteVoiceReach, REACH_FRESH_MS, voiceReachOf } from '../voiceReach';

const pc = {} as RTCPeerConnection;
const sample = (at: number, packetsSent: number, reportAt?: number, fractionLost = 0, on = pc) => noteVoiceReach('ann', on, new Map<string, Record<string, unknown>>([
  ['out', { type: 'outbound-rtp', kind: 'audio', packetsSent, timestamp: at }],
  ['cam', { type: 'remote-inbound-rtp', kind: 'video', timestamp: at, fractionLost: 0 }],
  ...(reportAt === undefined ? [] : [['in', { type: 'remote-inbound-rtp', kind: 'audio', timestamp: reportAt, fractionLost }] as [string, Record<string, unknown>]]),
]), at);

beforeEach(() => forgetVoiceReach());
afterEach(() => forgetVoiceReach());

it('is confirmed by a fresh report, and stays so when one goes missing', () => {
  expect(voiceReachOf('ann', pc, 0)).toBe('checking');
  sample(5_000, 250, 4_000);
  expect(voiceReachOf('ann', pc, 5_000)).toBe('reaching');
  sample(10_000, 500, 4_000);
  sample(15_000, 750, 4_000);
  expect(voiceReachOf('ann', pc, 15_000)).toBe('reaching');
});

it('stops claiming it once their device goes quiet', () => {
  sample(5_000, 250, 4_000);
  for (let at = 10_000; at <= 30_000; at += 5_000) sample(at, at / 20, 4_000);
  expect(voiceReachOf('ann', pc, 5_000 + REACH_FRESH_MS + 5_000)).toBe('unconfirmed');
});

it('does not take an old report read late for a voice arriving now', () => {
  sample(65_000, 250, 1_000);
  expect(voiceReachOf('ann', pc, 65_000)).toBe('checking');
  sample(70_000, 500, 55_000);
  expect(voiceReachOf('ann', pc, 70_000)).toBe('reaching');
  expect(voiceReachOf('ann', pc, 76_000)).not.toBe('reaching');
});

it('does not take a total loss, or word about the camera, for a voice that arrived', () => {
  for (let at = 5_000; at <= 30_000; at += 5_000) sample(at, at / 20, at, 1);
  expect(voiceReachOf('ann', pc, 30_000)).toBe('unconfirmed');
});

it('waits again after the mic was off, and on a new connection', () => {
  for (let at = 5_000; at <= 40_000; at += 5_000) sample(at, 0);
  expect(voiceReachOf('ann', pc, 40_000)).toBe('checking');
  sample(45_000, 250, 44_000);
  expect(voiceReachOf('ann', pc, 45_000)).toBe('reaching');
  expect(voiceReachOf('ann', {} as RTCPeerConnection, 45_000)).toBe('checking');
});
