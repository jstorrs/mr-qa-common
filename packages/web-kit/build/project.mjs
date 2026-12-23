// A project's web/build.json: its name and links, and the pages it builds. mr-qa-web-build reads the same file
// (packages/mr-qa-web-build/src/mrqa_web_build/project.py describes it) to vendor what each page carries.
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Read `<web>/build.json`, with `web` and `root` (the project's own directory) as absolute paths added. */
export const readProject = (web) => {
  const project = JSON.parse(readFileSync(path.join(web, 'build.json'), 'utf8'));
  if (!project.pages?.length) throw new Error('web/build.json: no pages');
  return { ...project, web: path.resolve(web), root: path.resolve(web, '..') };
};

/** The page called `name`; the first one, which carries dcm2niix, when there is no such page. */
export const pageNamed = (project, name) => project.pages.find((p) => p.name === name) ?? project.pages[0];
