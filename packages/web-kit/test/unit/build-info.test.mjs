// The footer line that says which build the page is and where a newer one is (build/build-info.mjs).
import { describe, expect, test } from 'vitest';
import {
  injectBuildInfo,
  MARKER,
  projectVersion,
  readCommit,
  renderBuildInfo,
} from '../../build/build-info.mjs';

const PROJECT = {
  name: 'acr-mr-qa',
  repository: 'https://github.com/jstorrs/acr-mr-qa',
  site: 'https://jstorrs.github.io/acr-mr-qa/',
  siteLabel: 'what acr-mr-qa is',
};
const APP = 'https://jstorrs.github.io/acr-mr-qa/app/';
const SHA = '8ec80a3c0ffee0000000000000000000000000ab';
const COMMIT = { sha: SHA, date: '2026-11-07', modified: false };

const links = (html) =>
  [...html.matchAll(/<a href="([^"]*)" target="_blank" rel="noopener noreferrer">([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]);

describe('renderBuildInfo', () => {
  test('names the version, the commit and its date, and links the site and the repository', () => {
    const html = renderBuildInfo(PROJECT, { version: '0.1.0', commit: COMMIT });
    expect(html).toContain('acr-mr-qa 0.1.0, built from ');
    expect(html).toContain('(2026-11-07)');
    expect(html).toContain(`data-commit="${SHA}"`);
    expect(links(html)).toEqual([
      [`${PROJECT.repository}/commit/${SHA}`, '8ec80a3'],
      [APP, 'jstorrs.github.io/acr-mr-qa/app/'],
      [PROJECT.site, 'what acr-mr-qa is'],
      [PROJECT.repository, 'GitHub'],
    ]);
    // Every link opens in a new tab: following one must not lose the page's work.
    expect(html.match(/<a /g)).toHaveLength(4);
  });

  test('says when the tree had local changes', () => {
    expect(renderBuildInfo(PROJECT, { version: '0.1.0', commit: { ...COMMIT, modified: true } })).toContain(
      '(2026-11-07, with local changes)',
    );
  });

  test('outside a git checkout it still links the site and the repository', () => {
    const html = renderBuildInfo(PROJECT, { version: '0.1.0', commit: null });
    expect(html).toContain('acr-mr-qa 0.1.0, built outside a git checkout.');
    expect(html).toContain('data-commit=""');
    expect(links(html).map(([href]) => href)).toEqual([APP, PROJECT.site, PROJECT.repository]);
  });

  test('escapes what it is given', () => {
    const html = renderBuildInfo(PROJECT, { version: '1<2&"3"', commit: null });
    expect(html).toContain('acr-mr-qa 1&lt;2&amp;&quot;3&quot;,');
    expect(html).not.toContain('1<2');
  });
});

describe('injectBuildInfo', () => {
  test('replaces the marker', () => {
    const out = injectBuildInfo(`<footer>${MARKER}</footer>`, PROJECT, { version: '0.1.0', commit: null });
    expect(out).toMatch(/^<footer><p id="build-info" [^>]*>.*<\/p><\/footer>$/);
  });

  test.each([
    ['missing', '<footer></footer>'],
    ['twice', `${MARKER}${MARKER}`],
  ])('fails when the marker is %s', (_, html) => {
    expect(() => injectBuildInfo(html, PROJECT, { version: '0.1.0', commit: null })).toThrow(/exactly once/);
  });
});

describe('projectVersion', () => {
  test('reads the [project] version', () => {
    expect(projectVersion('[build-system]\nrequires = []\n\n[project]\nname = "x"\nversion = "1.2.3"\n')).toBe('1.2.3');
  });

  test('ignores a version outside [project]', () => {
    expect(() => projectVersion('[tool.x]\nversion = "9"\n\n[project]\nname = "x"\n')).toThrow(/no \[project\] version/);
  });
});

test('readCommit reads this checkout', () => {
  const commit = readCommit(process.cwd());
  expect(commit).not.toBeNull();
  expect(commit?.sha).toMatch(/^[0-9a-f]{40}$/);
  expect(commit?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});
