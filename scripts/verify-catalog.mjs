#!/usr/bin/env node
// Checks catalog.json against catalog.json.sig with the public key in catalog.pub. Node 22, no dependencies.
//
//   node scripts/verify-catalog.mjs
//
// The owner signs after each build (the private key is never in this repository):
//   TAURI_SIGNING_PRIVATE_KEY=... TAURI_SIGNING_PRIVATE_KEY_PASSWORD= npx --yes @tauri-apps/cli@2 signer sign catalog.json
//
// Both files are base64 of minisign's own text format. The signature covers the BLAKE2b-512 hash of the file.

import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
const lines = (wrapped) => Buffer.from(wrapped.trim(), 'base64').toString('utf8').split(/\r?\n/);

/** Returns null when the signature is good, otherwise the reason it is not. */
export function problemWith(data, signature, publicKey) {
  const key = Buffer.from(lines(publicKey)[1] ?? '', 'base64');
  const [, sigLine = '', trusted = '', globalLine = ''] = lines(signature);
  const sig = Buffer.from(sigLine, 'base64');
  const globalSig = Buffer.from(globalLine, 'base64');
  if (key.length !== 42 || key.toString('latin1', 0, 2) !== 'Ed') return 'catalog.pub is not a minisign public key';
  if (sig.length !== 74 || sig.toString('latin1', 0, 2) !== 'ED') return 'catalog.json.sig is not a prehashed minisign signature';
  if (!sig.subarray(2, 10).equals(key.subarray(2, 10))) return 'catalog.json.sig was made with another key';
  const ed = createPublicKey({ key: Buffer.concat([SPKI_ED25519, key.subarray(10)]), format: 'der', type: 'spki' });
  const hash = createHash('blake2b512').update(data).digest();
  if (!verify(null, hash, ed, sig.subarray(10))) return 'catalog.json does not match its signature';
  const comment = Buffer.from(trusted.replace(/^trusted comment: /, ''));
  if (!verify(null, Buffer.concat([sig.subarray(10), comment]), ed, globalSig)) return 'the trusted comment was changed';
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = join(fileURLToPath(import.meta.url), '..', '..');
  const read = (name) => readFileSync(join(root, name));
  const problem = problemWith(read('catalog.json'), read('catalog.json.sig').toString(), read('catalog.pub').toString());
  if (problem) {
    console.error(`${problem}. Build, then sign catalog.json again.`);
    process.exit(1);
  }
  console.log('catalog.json is signed.');
}
