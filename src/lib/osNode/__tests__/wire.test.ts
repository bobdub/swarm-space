import { expect, it } from 'vitest';
import { decode, encode, keepKeys } from '../wire';

it('a key of the page that scripts may not take out is stored by SwarmOS, and stays closed to scripts', async () => {
  const before = crypto.subtle.generateKey;
  const lost = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await expect(encode(lost)).rejects.toThrow();
  keepKeys();
  try {
    const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const ec = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    for (const key of [aes, ec.privateKey]) {
      expect(key.extractable).toBe(false);
      await expect(crypto.subtle.exportKey('jwk', key)).rejects.toThrow();
    }
    const there = await decode(await encode({ aes, ec })) as { aes: CryptoKey; ec: CryptoKeyPair };
    expect([there.aes.extractable, there.ec.privateKey.extractable, there.ec.publicKey.extractable]).toEqual([false, false, true]);
    const iv = new Uint8Array(12), text = new Uint8Array([1, 2]);
    expect(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, there.aes, await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, text)))).toEqual(text);
    const how = { name: 'ECDSA', hash: 'SHA-256' };
    expect(await crypto.subtle.verify(how, ec.publicKey, await crypto.subtle.sign(how, there.ec.privateKey, text), text)).toBe(true);
    // It can go back again.
    expect(((await decode(await encode(there.aes))) as CryptoKey).usages).toEqual(['encrypt', 'decrypt']);
  } finally { crypto.subtle.generateKey = before; }
});
