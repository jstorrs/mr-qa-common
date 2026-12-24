/** Messages between a generator page and its worker. Both ends are built together, so neither validates. */
import type { EncodedAsset } from '../core/assets';

export type GeneratorStage = 'decode' | 'runtime' | 'packages' | 'wheels' | 'import';
export const GENERATOR_STAGES: readonly GeneratorStage[] = ['decode', 'runtime', 'packages', 'wheels', 'import'];

/** `boot` once, first; `generate` after `ready`, one at a time. */
export type ToGenerator =
  | { readonly type: 'boot'; readonly assets: readonly EncodedAsset[] }
  /** `args` are the text arguments of the module's `generate`; the first is the settings as JSON. */
  | { readonly type: 'generate'; readonly args: readonly string[] };

export type FromGenerator =
  | { readonly type: 'stage'; readonly name: GeneratorStage }
  | { readonly type: 'ready' }
  /** How far `generate` is, from 0 to 1. Only from a module that reports it. */
  | { readonly type: 'progress'; readonly value: number }
  /** What `generate` returned; the buffers are transferred. */
  | { readonly type: 'generated'; readonly summary: string; readonly pixels: ArrayBuffer; readonly archive: ArrayBuffer }
  /** The settings were refused, or rendering failed. Python carries on. */
  | { readonly type: 'rejected'; readonly message: string }
  /** The boot failed; the worker is of no more use. */
  | { readonly type: 'failed'; readonly message: string }
  | { readonly type: 'refused'; readonly url: string }
  | { readonly type: 'violation'; readonly directive: string; readonly blocked: string };
