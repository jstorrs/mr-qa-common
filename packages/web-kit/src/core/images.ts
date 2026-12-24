/** The images Python's `encode_images` (`mrqa_scan_kit.page.inspection`) sends. Pure. */
export interface EncodedImages {
  readonly count: number;
  readonly rows: number;
  readonly columns: number;
  /** Encoded steps to one unit of the images. */
  readonly scale: number;
  /** Base64 of little-endian uint16. */
  readonly pixels: string;
}
export interface PixelImage {
  readonly rows: number;
  readonly columns: number;
  readonly pixels: Uint16Array;
}

export const decodeImages = ({ count, rows, columns, pixels }: EncodedImages): PixelImage[] => {
  const bytes = Uint8Array.from(atob(pixels), (c) => c.charCodeAt(0));
  if (bytes.byteLength !== count * rows * columns * 2) throw new Error('Python sent images of an unexpected size');
  return Array.from({ length: count }, (_, i) => ({ rows, columns, pixels: new Uint16Array(bytes.buffer, i * rows * columns * 2, rows * columns) }));
};
