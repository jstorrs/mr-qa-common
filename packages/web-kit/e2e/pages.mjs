/**
 * Tests that hold for every project's QA page, from its web/build.json: what the build wrote, the third-party notices
 * and the footer. `project` is `readProject`'s.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const HEADINGS = ['## Pyodide ', '## CPython ', '## dcm2niix ', '## numpy '];

/** Read `web/build.json` in the project's `web` directory. */
export const readProject = (web) => ({ ...JSON.parse(fs.readFileSync(path.join(web, 'build.json'), 'utf8')), web });

/** Register the tests of web/dist. They need no browser. */
export function registerBuildTests({ web, pages }) {
  test('dist holds only the pages', () => {
    assert.deepEqual(fs.readdirSync(path.join(web, 'dist')).sort(), pages.map((p) => p.output).sort());
  });

  test('every asset of a page is embedded once, and no other', () => {
    const { assets } = JSON.parse(fs.readFileSync(path.join(web, 'vendor/manifest.json'), 'utf8'));
    for (const { name: page, output } of pages) {
      const html = fs.readFileSync(path.join(web, 'dist', output), 'latin1');
      for (const { name, pages: carriers } of assets) {
        assert.equal(html.split(`data-name="${name}"`).length - 1, carriers.includes(page) ? 1 : 0, `${name} in ${output}`);
      }
    }
  });
}

/**
 * Register the tests of "About & licences" and the footer on an open QA page. `getPage` returns the page, which must
 * have finished booting: until then the stages above the footer keep moving what a click is aimed at. `workerViolations`
 * runs in the page and returns the CSP violations its Python worker saw.
 */
export function registerAboutTests(getPage, { web, name, repository, site }, workerViolations) {
  test('"About & licences" shows the notices, with no network and no CSP violation', { timeout: 60_000 }, async (t) => {
    const page = getPage();
    // Lazy: nothing is unpacked until the section is opened.
    const before = await page.evaluate(() => ({
      block: document.getElementById('notices-data') !== null,
      text: document.getElementById('notices').textContent,
      notices: document.getElementById('about').dataset.notices ?? null,
    }));
    assert.deepEqual(before, { block: true, text: '', notices: null });
    t.after(() => page.evaluate(() => {
      document.getElementById('about').open = false;
      window.scrollTo(0, 0);
    }));
    await page.click('#about > summary');
    await page.waitFor(() => document.getElementById('about').dataset.notices !== undefined);
    const state = await page.evaluate(() => ({
      notices: document.getElementById('about').dataset.notices,
      text: document.getElementById('notices').textContent,
      blockLeft: document.getElementById('notices-data') !== null,
      pageViolations: window.__cspViolations,
    }));
    assert.equal(state.notices, 'shown', state.text);
    for (const heading of HEADINGS) assert.ok(state.text.includes(`\n${heading}`), `no "${heading}" heading`);
    assert.equal(state.text, fs.readFileSync(path.join(web, 'THIRD_PARTY_NOTICES.md'), 'utf8'));
    assert.equal(state.blockLeft, false, 'the inert block was not removed once read');
    assert.deepEqual(state.pageViolations, []);
    assert.deepEqual(await page.evaluate(workerViolations), []);
    assert.deepEqual(page.pageErrors, []);
    assert.deepEqual(page.requests.filter((u) => !/^(file|data|blob):/.test(u)), []);
  });

  // build/build-info.mjs: the footer says which build this is and links where a newer one is.
  test('the footer names the build and links the site and the repository', async () => {
    const page = getPage();
    const info = await page.evaluate(() => {
      const p = document.getElementById('build-info');
      return p && {
        text: p.textContent,
        version: p.dataset.version,
        commit: p.dataset.commit,
        links: [...p.querySelectorAll('a')].map((a) => ({ href: a.href, target: a.target, rel: a.rel })),
      };
    });
    assert.ok(info, 'no #build-info in the footer');
    assert.match(info.version, /^\d+\.\d+\.\d+/);
    assert.match(info.commit, /^[0-9a-f]{40}$/);
    assert.ok(info.text.startsWith(`${name} ${info.version}, built from ${info.commit.slice(0, 7)} (`), info.text);
    assert.deepEqual(info.links.map((l) => l.href), [`${repository}/commit/${info.commit}`, `${site}app/`, site, repository]);
    for (const l of info.links) assert.deepEqual([l.target, l.rel], ['_blank', 'noopener noreferrer']);
  });
}
