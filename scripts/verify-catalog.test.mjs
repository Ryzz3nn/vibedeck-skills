import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { problemWith } from './verify-catalog.mjs';

const wrap = (text) => Buffer.from(text).toString('base64');

function signer(id = 'testkey1') {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const keyId = Buffer.from(id);
  return {
    pub: wrap(`untrusted comment: test\n${Buffer.concat([Buffer.from('Ed'), keyId, raw]).toString('base64')}\n`),
    sign(data, comment = 'timestamp:1') {
      const sig = sign(null, createHash('blake2b512').update(data).digest(), privateKey);
      const global = sign(null, Buffer.concat([sig, Buffer.from(comment)]), privateKey);
      const line = Buffer.concat([Buffer.from('ED'), keyId, sig]).toString('base64');
      return wrap(`untrusted comment: test\n${line}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`);
    },
  };
}

test('accepts a good signature', () => {
  const key = signer();
  assert.equal(problemWith(Buffer.from('list'), key.sign(Buffer.from('list')), key.pub), null);
});

test('refuses changed data, another key and junk', () => {
  const key = signer();
  const good = key.sign(Buffer.from('list'));
  assert.match(problemWith(Buffer.from('lisT'), good, key.pub), /does not match/);
  assert.match(problemWith(Buffer.from('list'), good, signer('testkey2').pub), /another key/);
  assert.match(problemWith(Buffer.from('list'), good, signer().pub), /does not match/);
  assert.match(problemWith(Buffer.from('list'), '', key.pub), /not a prehashed/);
});

test('refuses a changed trusted comment', () => {
  const key = signer();
  const text = Buffer.from(key.sign(Buffer.from('list')), 'base64').toString().replace('timestamp:1', 'timestamp:2');
  assert.match(problemWith(Buffer.from('list'), wrap(text), key.pub), /trusted comment/);
});
