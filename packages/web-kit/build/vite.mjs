// The whole Vite config of a project's web/: single-file pages that open from file://, one build per page.
//   // web/vite.config.mjs
//   import { webConfig } from '@mr-qa/web-kit/build/vite.mjs';
//   export default webConfig(import.meta.dirname);
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { buildInfo } from './build-info.mjs';
import { classicDcm2niixGlue, dcm2niixVersion, dcm2niixWasmBlock } from './dcm2niix.mjs';
import { bundledPackages, noticesBlock } from './notices.mjs';
import { pageNamed, readProject } from './project.mjs';
import { classicPyodideAsm, noInlinedWasm, pyodideAssets } from './pyodide.mjs';

/**
 * Pyodide's and dcm2niix's own files draw warnings that are known and harmless here: Node-only branches import `node:*` modules (Vite
 * stubs them; the branches never run in a browser), and Emscripten's EM_ASM and `emscripten_run_script` paths use
 * direct `eval` (never reached: the page's CSP has no 'unsafe-eval', and e2e/boot.test.mjs fails on a violation).
 * Only those, from node_modules/pyodide and node_modules/@niivue/dcm2niix, are dropped, so a new warning still shows.
 */
const PYODIDE_FILE = /\/node_modules\/(pyodide|@niivue\/dcm2niix)\//;
const quietPyodide = (level, log, handler) => {
  const fromPyodide = PYODIDE_FILE.test(log.id ?? '') || PYODIDE_FILE.test(log.message);
  const known = log.code === 'EVAL' || log.code === 'COMMONJS_VARIABLE_IN_ESM' || /externalized for browser compatibility/.test(log.message);
  if (level === 'warn' && fromPyodide && known) return;
  handler(level, log);
};

/** Ship the page as `output`, the name a user sees in their downloads. */
const pageName = ({ input, output }) => ({
  name: 'page-name',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = bundle[input];
    if (!page) throw new Error(`page-name: no ${input} in the bundle`);
    delete bundle[input];
    this.emitFile({ type: 'asset', fileName: output, source: page.source });
  },
});

/**
 * The config for the project whose page source is in `web`, from its build.json. Each page is one build, because a
 * single-file page cannot share chunks with another: `vite build` makes the first page and `vite build --mode <name>`
 * another, beside it. Only the first carries dcm2niix, and every npm package the notices cover.
 */
export const webConfig = (web) =>
  defineConfig(({ mode }) => {
    const project = readProject(web);
    const page = pageNamed(project, mode);
    const main = page === project.pages[0];
    const packages = bundledPackages(web, { every: main }); // one record across the page build and its worker builds
    return {
      define: { __DCM2NIIX_VERSION__: JSON.stringify(dcm2niixVersion(web)) },
      plugins: [
        buildInfo(project),
        viteSingleFile(),
        pyodideAssets(web, page.name),
        ...(main ? [dcm2niixWasmBlock(web)] : []),
        noticesBlock(project),
        noInlinedWasm(),
        packages.page,
        pageName(page),
      ],
      build: {
        modulePreload: { polyfill: false }, // useless in a single-file build
        emptyOutDir: main, // the first page is built first, and the others are added beside it
        rolldownOptions: { input: page.input, onLog: quietPyodide }, // Vite routes the worker build's logs through this one too
      },
      resolve: {
        alias: { '@dcm2niix-glue': path.join(web, 'node_modules/@niivue/dcm2niix/dist/dcm2niix.jpeg.js') },
      },
      // The Pyodide and dcm2niix workers are classic: ES-module blob workers fail on file:// in Chrome.
      worker: {
        format: 'iife',
        plugins: () => [classicPyodideAsm(), classicDcm2niixGlue(), packages.worker],
        rolldownOptions: { output: { strict: true } }, // "use strict" at the top of the worker script
      },
      test: {
        include: ['test/unit/**/*.test.ts'],
        environment: 'node',
        testTimeout: 30_000,
        server: { deps: { inline: ['@mr-qa/web-kit'] } }, // it ships TypeScript source
      },
    };
  });
