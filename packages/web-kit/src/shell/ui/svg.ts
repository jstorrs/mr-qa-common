/** `h` for SVG elements. */
export const svg = (tag: string, attrs: Readonly<Record<string, string | number>> = {}, ...children: (Node | string)[]): SVGElement => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  el.append(...children);
  return el;
};
