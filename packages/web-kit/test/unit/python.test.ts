import { afterEach, beforeEach, expect, expectTypeOf, test, vi, type Mock } from 'vitest';
import { startPython, type Python, type PythonState } from '../../src/shell/python';

let worker: EventTarget & { postMessage: Mock; terminate: Mock };
const createWorker = (): Worker => {
  worker = Object.assign(new EventTarget(), { postMessage: vi.fn(), terminate: vi.fn() });
  return worker as unknown as Worker;
};

const send = (data: unknown): void => {
  worker.dispatchEvent(new MessageEvent('message', { data }));
};

beforeEach(() => {
  const asset = { dataset: { name: 'a.whl', kind: 'wheel' }, textContent: 'AA==', remove: vi.fn() };
  vi.stubGlobal('document', { querySelectorAll: () => [asset] });
});
afterEach(() => vi.unstubAllGlobals());

test('Python.call requires the tuple for the chosen function', () => {
  type Call = Parameters<Python['call']>;
  expectTypeOf<['names_json', [Map<string, Uint8Array>]]>().toExtend<Call>();
  expectTypeOf<['analyze_json', [Uint8Array, string]]>().not.toExtend<Call>();
  expectTypeOf<['names_json', [string[]]]>().not.toExtend<Call>();
  expectTypeOf<['contract_json' | 'names_json', []]>().not.toExtend<Call>();
});

test('a bridge error only rejects its own call and a result keeps the original JSON text', async () => {
  const python = startPython(createWorker, vi.fn());
  send({ type: 'ready', contract: '{}' });
  const bytes = new Uint8Array(1);
  const failed = python.call('analyze_json', [bytes, null, 'scan']);
  const files = new Map([['a.json', bytes]]);
  const names = python.call('names_json', [files]);
  await python.ready;
  expect(worker.postMessage).toHaveBeenCalledWith({ type: 'call', id: 0, fn: 'analyze_json', args: [bytes, null, 'scan'] });
  expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'call', id: 1, fn: 'names_json', args: [files] });
  send({ type: 'error', id: 0, message: 'bad call' });
  send({ type: 'result', id: 1, value: '{"value": 2.0}\n' });
  await expect(failed).rejects.toThrow('bad call');
  await expect(names).resolves.toBe('{"value": 2.0}\n');
  expect(python.state.type).toBe('ready');
});

test('synchronous startup failure is reported before startPython returns', async () => {
  vi.stubGlobal('document', { querySelectorAll: () => [] });
  const onEvent = vi.fn();
  const python = startPython(createWorker, onEvent);
  expect(python.state.type).toBe('failed');
  expect(onEvent).toHaveBeenCalledWith(python.state);
  await expect(python.ready).rejects.toThrow('no embedded Python');
  await expect(python.call('contract_json', [])).rejects.toThrow('no embedded Python');
  expect(worker.postMessage).not.toHaveBeenCalled();
});

test('a boot failure rejects calls waiting for readiness without posting them', async () => {
  const states: PythonState[] = [];
  const python = startPython(createWorker, () => states.push(python.state));
  expect(python.state.type).toBe('booting');
  const waiting = python.call('contract_json', []);
  send({ type: 'error', message: 'boot failed' });
  expect(states.map((state) => state.type)).toEqual(['failed']);
  await expect(python.ready).rejects.toThrow('boot failed');
  await expect(waiting).rejects.toThrow('boot failed');
  expect(worker.postMessage).toHaveBeenCalledTimes(1); // boot only
});

test('readiness and a subsequent crash are visible during notification, and the crash rejects pending and later calls', async () => {
  const states: PythonState[] = [];
  const python = startPython(createWorker, () => states.push(python.state));
  const pending = python.call('contract_json', []);
  send({ type: 'ready', contract: '{}' });
  await expect(python.ready).resolves.toBe('{}');
  expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'call', id: 0, fn: 'contract_json', args: [] });

  send({ type: 'error', message: 'worker died' });
  send({ type: 'error', message: 'late error' });
  expect(states.map((state) => state.type)).toEqual(['ready', 'crashed']);
  await expect(pending).rejects.toThrow('worker died');
  await expect(python.call('contract_json', [])).rejects.toThrow('worker died');
  await expect(python.ready).resolves.toBe('{}');
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});

test('a simulated scan reports its progress and hands over its buffers', async () => {
  const python = startPython(createWorker, vi.fn());
  const onProgress = vi.fn();
  const scan = python.generate(['{}', '20261224'], onProgress);
  const refused = python.generate(['{}']);
  send({ type: 'ready', contract: '{}' });
  await python.ready;
  expect(worker.postMessage).toHaveBeenCalledWith({ type: 'generate', id: 0, args: ['{}', '20261224'] });
  send({ type: 'progress', id: 0, value: 0.5 });
  const made = { summary: '{}', pixels: new ArrayBuffer(2), archive: new ArrayBuffer(4) };
  send({ type: 'generated', id: 0, ...made });
  send({ type: 'error', id: 1, message: 'snr is too low' });
  await expect(scan).resolves.toEqual(made);
  await expect(refused).rejects.toThrow('snr is too low');
  expect(onProgress).toHaveBeenCalledWith(0.5);
  expect(python.state.type).toBe('ready');
});
