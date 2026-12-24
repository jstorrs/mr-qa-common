/** Keeps the labels of an image's drawing inside it and off each other. Pure. */
export interface LabelBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const overlaps = (a: LabelBox, b: LabelBox): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Each box shifted inside `frame`, then down or up to the nearest place clear of those before it, where there is one. */
export const placeLabels = (boxes: readonly LabelBox[], frame: LabelBox): LabelBox[] => {
  const placed: LabelBox[] = [];
  for (const box of boxes) {
    const x = Math.max(frame.x, Math.min(box.x, frame.x + frame.width - box.width));
    const [top, bottom] = [frame.y, frame.y + frame.height - box.height];
    const wanted = Math.max(top, Math.min(box.y, bottom));
    const places = [wanted, ...placed.flatMap((b) => [b.y - box.height, b.y + b.height])]
      .filter((y) => y >= top && y <= bottom)
      .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted));
    const y = places.find((at) => !placed.some((b) => overlaps({ ...box, x, y: at }, b))) ?? wanted;
    placed.push({ ...box, x, y });
  }
  return placed;
};
