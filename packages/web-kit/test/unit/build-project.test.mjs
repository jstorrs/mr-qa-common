// web/build.json as the Vite build reads it: a wrong page name must not build the wrong page's assets silently.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { pageNamed, readProject } from '../../build/project.mjs';
import { pyodideAsmUrl } from '../../build/pyodide.mjs';
import { ASSET_BASE } from '../../src/core/asset-fetch.ts';

const webWith = (project) => {
  const web = mkdtempSync(path.join(tmpdir(), 'web-'));
  writeFileSync(path.join(web, 'build.json'), JSON.stringify(project));
  return web;
};

test('the project knows where it is, and its first page is the default', () => {
  const web = webWith({ name: 'x', pages: [{ name: 'qa' }, { name: 'phantom' }] });
  const project = readProject(web);
  expect(project.root).toBe(path.dirname(web));
  expect(pageNamed(project, 'phantom').name).toBe('phantom');
  // Vite's own modes, `production` and `test`, name no page.
  expect(pageNamed(project, 'production').name).toBe('qa');
});

test('a project with no pages is refused', () => {
  expect(() => readProject(webWith({ name: 'x', pages: [] }))).toThrow(/no pages/);
});

test('the URL given to pyodide.asm.mjs is under the base the worker answers for', () => {
  expect(pyodideAsmUrl.startsWith(ASSET_BASE)).toBe(true);
});
