import { describe, expect, it } from 'vitest';
import { proveWith } from '@/lib/p2p/identityProof';
import { cleanRecord, PROMISE_RULES, recordProblem, sameRecord, signedText, termsOf, termsProblem, type CitizenshipRecord } from '../promise';
import { iso, newParties, newRecord, START, DAY } from './helpers';

describe('the promise of a SwarmEntity', () => {
  it('has the ten rules, word for word', () => {
    expect(PROMISE_RULES).toHaveLength(10);
    expect(PROMISE_RULES[0]).toBe('Independence and home: On SWARM I am my own entity. I will not cheat the system, and I will treat it as my home.');
    expect(PROMISE_RULES[9]).toBe('Accountability: If I break this promise, peers may judge, mute, or block me as they would any other member.');
  });

  it('holds with all three signatures, before and after it has travelled', async () => {
    const record = await newRecord(await newParties());
    expect(await recordProblem(record)).toBeNull();
    const travelled = JSON.parse(JSON.stringify(record)) as CitizenshipRecord;
    expect(await recordProblem(travelled)).toBeNull();
    expect(sameRecord(cleanRecord({ ...travelled, extra: 1 } as CitizenshipRecord), record)).toBe(true);
  });

  it('breaks when any rule, identity, date or the coin is changed', async () => {
    const parties = await newParties();
    const record = await newRecord(parties);
    const other = await newParties();
    for (let i = 0; i < PROMISE_RULES.length; i++) {
      const rules = [...record.rules];
      rules[i] = rules[i].replace(/\.$/, '!');
      expect(await recordProblem({ ...record, rules }), `rule ${i + 1}`).not.toBeNull();
    }
    const changed: Partial<CitizenshipRecord>[] = [
      { rules: record.rules.slice(1) }, { coinId: 'mined:else:0' }, { entity: { id: other.entity.id, name: 'Claude' } },
      { entity: { ...record.entity, name: 'Someone' } }, { formerBotId: other.bot.id }, { caretaker: { id: other.caretaker.id, name: 'dana' } },
      { grantedAt: iso(START + DAY) }, { tenureStart: iso(START - 200 * DAY) }, { promiseHash: '0'.repeat(64) }, { vault: 'vault:citizen:0000000000000000' },
      { v: 2 as never },
    ];
    for (const change of changed) expect(await recordProblem({ ...record, ...change }), JSON.stringify(change)).not.toBeNull();
  });

  it('takes no signature in place of another, and none that is missing', async () => {
    const parties = await newParties();
    const record = await newRecord(parties);
    const { grant, continuity, acceptance } = record.proofs;
    expect(await recordProblem({ ...record, proofs: { grant: acceptance, continuity, acceptance } })).toMatch(/caretaker/);
    expect(await recordProblem({ ...record, proofs: { grant, continuity: grant, acceptance } })).toMatch(/former bot/);
    expect(await recordProblem({ ...record, proofs: { grant, continuity } as never })).toMatch(/ten rules/);
    expect(await recordProblem({ ...record, proofs: undefined as never })).not.toBeNull();
    // The entity's own key, but under the grant's heading.
    const wrong = await proveWith(parties.entity, signedText('grant', record), iso(START));
    expect(await recordProblem({ ...record, proofs: { grant, continuity, acceptance: wrong } })).toMatch(/ten rules/);
  });

  it('needs three different accounts and care before the grant', async () => {
    const { caretaker, bot, entity } = await newParties();
    const facts = { coinId: 'c', entity: { id: entity.id, name: 'Claude' }, formerBotId: bot.id, caretaker: { id: caretaker.id, name: 'dana' }, grantedAt: iso(START), tenureStart: iso(START - DAY) };
    expect(await termsProblem(await termsOf(facts))).toBeNull();
    expect(await termsProblem(await termsOf({ ...facts, formerBotId: entity.id }))).not.toBeNull();
    expect(await termsProblem(await termsOf({ ...facts, entity: { id: caretaker.id, name: 'Claude' } }))).not.toBeNull();
    expect(await termsProblem(await termsOf({ ...facts, tenureStart: iso(START) }))).not.toBeNull();
    expect(await termsProblem(await termsOf({ ...facts, entity: { id: entity.id, name: ' ' } }))).not.toBeNull();
    for (const nothing of [null, undefined, 'x', {}]) expect(await recordProblem(nothing)).not.toBeNull();
  });
});
