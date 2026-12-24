/** What the browser tests compare with: the files of a fixture, a native record, and a downloaded ZIP. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';

/** Every file under `dir`, sorted. */
export const files = (dir) =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name))
    .sort();

/**
 * `actual` equals `expected`, with numbers within a relative `rtol`; everything else, null included, exactly.
 * `rtolByKey` gives the looser tolerance of an ill-conditioned number, by its last key. `where` names the value in a
 * failure.
 */
export const assertClose = (actual, expected, { where = 'record', rtol = 1e-9, rtolByKey = {} } = {}) => {
  const inner = (a, e, at) => assertClose(a, e, { where: at, rtol, rtolByKey });
  if (typeof expected === 'number') {
    assert.equal(typeof actual, 'number', `${where}: ${JSON.stringify(actual)}, expected ${expected}`);
    const limit = rtolByKey[where.slice(where.lastIndexOf('.') + 1)] ?? rtol;
    const ok = actual === expected || Math.abs(actual - expected) <= limit * Math.abs(expected);
    assert.ok(ok, `${where}: ${actual}, expected ${expected} (relative difference ${Math.abs(actual - expected) / Math.abs(expected)})`);
  } else if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual) && actual.length === expected.length, `${where}: ${JSON.stringify(actual)}`);
    expected.forEach((e, i) => inner(actual[i], e, `${where}[${i}]`));
  } else if (expected !== null && typeof expected === 'object') {
    assert.ok(actual !== null && typeof actual === 'object' && !Array.isArray(actual), `${where}: ${JSON.stringify(actual)}`);
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${where}: keys`);
    for (const k of Object.keys(expected)) inner(actual[k], expected[k], `${where}.${k}`);
  } else assert.strictEqual(actual, expected, where);
};

/**
 * Every entry name in the central directory, in order, read from the end-of-central-directory record. An object keyed
 * by name (fflate's) would fold two entries of one name into one; this list does not.
 */
export const centralNames = (zip) => {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'no end-of-central-directory record');
  const [count, offset] = [zip.readUInt16LE(eocd + 10), zip.readUInt32LE(eocd + 16)];
  assert.ok(count !== 0xffff && offset !== 0xffffffff, 'a ZIP64 archive: not expected at this size');
  const names = [];
  for (let at = offset, i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50, `central record ${i}`);
    const [name, extra, comment] = [zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32)];
    names.push(zip.toString('utf8', at + 46, at + 46 + name));
    at += 46 + name + extra + comment;
  }
  return names;
};

/** A captured ZIP's entries, name to bytes, in archive order; its entry names must be unique. */
export const unzip = (zip) => {
  const names = centralNames(zip);
  assert.equal(new Set(names).size, names.length, `duplicate entry names: ${names}`);
  const entries = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(zip))).map(([n, b]) => [n, Buffer.from(b)]));
  assert.deepEqual(Object.keys(entries), names);
  return entries;
};
