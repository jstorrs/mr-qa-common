/** The page's embedded Pyodide files, on the main thread. */
import { parseEncodedAsset, type EncodedAsset } from '../core/assets';

/**
 * Take the inert asset blocks out of the page (scripts/vite-pyodide.mjs writes them) and parse them. Each element is
 * removed: its text has been copied into the boot message, and the page must not hold tens of megabytes twice.
 */
export const takeAssets = (): EncodedAsset[] => {
  const blocks = [...document.querySelectorAll<HTMLScriptElement>('script[type="application/octet-stream"][data-name]')];
  if (blocks.length === 0) throw new Error('This page has no embedded Python. Build it with `make web`.');
  return blocks.map((el) => {
    const asset = parseEncodedAsset(el.dataset, el.textContent ?? '');
    el.remove();
    return asset;
  });
};
