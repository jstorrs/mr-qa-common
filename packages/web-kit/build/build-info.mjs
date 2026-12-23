// Writes which build this page is, and where to find a newer one, into each page's footer.
// The page is a file people keep and pass on, so it says its version, the commit it was built from and that
// commit's date, and links to the published site (the latest build) and the repository. The date is the
// commit's, not the clock's, so two builds of one commit are the same page.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Where a page's HTML wants the footer line. */
export const MARKER = '<!--build-info-->';

/** The [project] version in a pyproject.toml's text; `where` names the file in an error. */
export const projectVersion = (pyproject, where = 'pyproject.toml') => {
  // The [project] table runs to the next table header, a line starting with `[`.
  const table = /^\[project\][ \t]*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(pyproject)?.[1] ?? '';
  const match = /^version\s*=\s*"([^"]+)"/m.exec(table);
  if (!match) throw new Error(`build-info: no [project] version in ${where}`);
  return match[1];
};

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/**
 * The commit the page is built from: `{ sha, date, modified }`, or null outside a git checkout. `modified` is
 * true when tracked files differ from that commit, so a local build with edits does not pass for the commit.
 */
export const readCommit = (root) => {
  try {
    const [sha, date] = git(root, 'show', '-s', '--format=%H %cs', 'HEAD').split(' ');
    const modified = git(root, 'status', '--porcelain', '--untracked-files=no') !== '';
    return { sha, date, modified };
  } catch {
    return null;
  }
};

const escape = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Following a link must not lose the work on the page, so each opens in a new tab.
const link = (href, text) => `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(text)}</a>`;

const bare = (url) => url.replace(/^https:\/\//, '');

/** The footer line, as HTML. The first argument is web/build.json's; the latest build is under `app/` on its site. */
export const renderBuildInfo = ({ name, repository, site, siteLabel }, { version, commit }) => {
  const app = `${site}app/`;
  let built;
  if (commit === null) built = 'built outside a git checkout';
  else {
    const short = commit.sha.slice(0, 7);
    const edits = commit.modified ? ', with local changes' : '';
    built = `built from ${link(`${repository}/commit/${commit.sha}`, short)} (${escape(commit.date)}${edits})`;
  }
  return (
    `<p id="build-info" data-version="${escape(version)}" data-commit="${escape(commit?.sha ?? '')}">` +
    `${escape(name)} ${escape(version)}, ${built}. ` +
    `The latest version is at ${link(app, bare(app))}, with ${link(site, siteLabel)}; ` +
    `the source is on ${link(repository, 'GitHub')}.</p>`
  );
};

/** Put the footer line in place of MARKER, which must be there exactly once. */
export const injectBuildInfo = (html, project, info) => {
  const parts = html.split(MARKER);
  if (parts.length !== 2) throw new Error(`build-info: the page must hold ${MARKER} exactly once, not ${parts.length - 1} times`);
  return parts.join(renderBuildInfo(project, info));
};

/** The Vite plugin. The version and commit are read once per build. */
export const buildInfo = (project) => {
  let info;
  return {
    name: 'build-info',
    transformIndexHtml(html) {
      const { root, versionFrom } = project;
      info ??= {
        version: projectVersion(readFileSync(path.join(root, versionFrom), 'utf8'), versionFrom),
        commit: readCommit(root),
      };
      return injectBuildInfo(html, project, info);
    },
  };
};
