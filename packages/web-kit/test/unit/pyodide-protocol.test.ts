import { describe, expect, expectTypeOf, test } from 'vitest';
import { baseArguments, isFromWorker, isToWorker, type ToWorker } from '../../src/shell/pyodide-protocol';

const asset = { name: 'x.whl', kind: 'wheel', gzip: false, base64: 'AA==' } as const;
const bytes = new Uint8Array(1);

describe('isToWorker', () => {
  test('a tuple for another bridge function cannot be sent', () => {
    const mismatch = { type: 'call', id: 0, fn: 'names_json', args: [['{}']] } as const;
    expectTypeOf(mismatch).not.toExtend<ToWorker>();
    expect(isToWorker(mismatch, baseArguments)).toBe(false);
  });

  test.each([
    { type: 'boot', assets: [asset] },
    { type: 'boot', assets: [] },
    { type: 'call', id: 0, fn: 'analyze_json', args: [bytes, null, 'scan'] },
    { type: 'call', id: 2, fn: 'names_json', args: [new Map([['scan.json', bytes]])] },
    { type: 'call', id: 3, fn: 'contract_json', args: [] },
    { type: 'call', id: 5, fn: 'document_json', args: [['{}', '{}']] },
  ] satisfies ToWorker[])('accepts %j', (m) => {
    expect(isToWorker(m, baseArguments)).toBe(true);
  });

  test.each([
    null,
    { type: 'boot' },
    { type: 'boot', assets: [{ ...asset, kind: 'sdist' }] },
    { type: 'call', id: 0, fn: 'eval', args: [] },
    { type: 'call', id: 0, fn: 'toString', args: [] },
    { type: 'call', id: 1.5, fn: 'contract_json', args: [] },
    { type: 'call', id: 0, fn: 'contract_json' },
    { type: 'stage', name: 'decode', elapsedMs: 1 },
  ])('refuses %j', (m) => {
    expect(isToWorker(m, baseArguments)).toBe(false);
  });

  test.each([
    ['analyze_json', [bytes, null]],
    ['analyze_json', [bytes.buffer, null, 'scan']],
    ['names_json', [new Map(), 'extra']],
    ['names_json', [new Map([[1, bytes]])]],
    ['names_json', [new Map([['scan.json', '{}']])]],
    ['document_json', []],
    ['document_json', ['{}']],
    ['document_json', [['{}', 2]]],
    ['document_json', [Array(1)]],
    ['contract_json', [null]],
  ])('refuses %s with arguments %j', (fn, args) => {
    expect(isToWorker({ type: 'call', id: 0, fn, args }, baseArguments)).toBe(false);
  });
});

describe('isFromWorker', () => {
  test.each([
    { type: 'stage', name: 'runtime', elapsedMs: 9400.5 },
    { type: 'ready', contract: '{}' },
    { type: 'result', id: 2, value: '{"kind": "report"}' },
    { type: 'error', message: 'boot failed' },
    { type: 'error', id: 2, message: 'TypeError' },
    { type: 'refused', url: 'https://example.org/' },
    { type: 'violation', directive: 'script-src-elem', blocked: 'data' },
  ])('accepts %j', (m) => {
    expect(isFromWorker(m)).toBe(true);
  });

  test.each([
    undefined,
    { type: 'stage', name: 'warmup', elapsedMs: 1 },
    { type: 'stage', name: 'decode' },
    { type: 'ready', contract: {} },
    { type: 'result', id: 2, value: { kind: 'report' } },
    { type: 'error', id: 'x', message: 'm' },
    { type: 'refused' },
    { type: 'violation', directive: 'x' },
    { type: 'boot', assets: [] },
  ])('refuses %j', (m) => {
    expect(isFromWorker(m)).toBe(false);
  });
});
