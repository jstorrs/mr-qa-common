import type { Shape } from './measurement-edit';
import {
  angle,
  caliperProfile,
  caliperStrip,
  distance,
  outerCrossings,
  profile,
  region,
  statistics,
  stripRange,
  type Baseline,
  type Plane,
  type Point,
} from './measure';

export interface Measurement {
  id: string;
  shape: Shape;
  slice: string;
  points: Point[];
  diameter?: number;
  level: number;
  baseline: Baseline;
  width: number;
}

export interface Slice extends Plane {
  key: string;
  bounds: number[];
  contains(p: Point): boolean;
  fromScreen(p: Point): Point;
  toScreen(p: Point): Point;
}

export const format = (n: number) => Number(n.toPrecision(5)).toString();
const pointList = (points: Point[]) => points.map((p) => p.x + ',' + p.y).join(' ');

interface Reading {
  geometry: string;
  brief: string;
  detail: string;
  min?: number;
  max?: number;
  plot?: string;
  guides?: string;
}

// SVG coordinates are numeric. Identifiers, geometry and readings are local
// to this viewer and contain no metadata or user-provided text.
export function describe(m: Measurement, plane: Slice, unit: string, active: boolean, preview: boolean): Reading {
  const { shape, points, diameter } = m;
  const [a, b, c] = points;
  const project = plane.toScreen;
  const vertices = points.map(project);
  const result: Reading = { geometry: '', brief: '', detail: '' };
  if (shape === 'Ruler' || shape === 'Angle') {
    result.geometry = `<polyline points="${pointList(vertices)}"/>`;
    if (!active) result.geometry += vertices.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="3"/>`).join('');
    if (shape === 'Angle') {
      if (!c) return result;
      const degrees = angle(a, b, c);
      result.brief = degrees === undefined ? '' : format(degrees) + '°';
      result.detail = result.brief ? 'Angle ' + result.brief : 'Choose three distinct points.';
      return result;
    }
  }
  if (shape === 'Ruler' || shape === 'Caliper') {
    const length = distance(a, b);
    const caliper = shape === 'Caliper';
    if (!caliper) {
      result.brief = format(length) + ' ' + unit;
      result.detail = 'Distance ' + result.brief;
      if (!active || preview) return result;
    }
    const strip = caliper && m.width !== 0 ? caliperStrip(plane, a, b, m.width) : undefined;
    if (caliper) result.geometry = `<polyline stroke-dasharray="6 5" points="${pointList(vertices)}"/>`;
    if (typeof strip === 'string') {
      result.detail = strip;
      return result;
    }
    const outline = strip ? `<polygon class="caliper-strip" points="${pointList(strip.corners.map(project))}"/>` : '';
    result.geometry = outline + result.geometry;
    if (preview) return result;
    if (strip && active) Object.assign(result, stripRange(plane, strip));
    const sampled = caliper ? caliperProfile(plane, a, b, strip) : undefined;
    const values = sampled?.values ?? profile(plane, a, b);
    if (!values.every(Number.isFinite)) {
      result.detail = caliper ? 'Caliper · Nonfinite profile' : result.detail + ' · Nonfinite profile';
      return result;
    }
    const min = Math.min(...values),
      max = Math.max(...values);
    const plotY = (value: number) => (max === min ? 15 : 28 - (26 * (value - min)) / (max - min));
    if (sampled) {
      const edges = outerCrossings(sampled, m.level, m.baseline);
      if (edges.threshold !== undefined && edges.threshold >= min && edges.threshold <= max)
        result.guides = `<path stroke-dasharray="3 2" d="M0 ${plotY(edges.threshold)} H200"/>`;
      if (edges.error !== undefined) result.detail = edges.error;
      else {
        const { left, right } = edges;
        const [start, end] = vertices;
        const at = (t: number) => ({ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t });
        const l = at(left),
          r = at(right);
        result.geometry =
          outline +
          `<path stroke-dasharray="6 5" d="M${pointList([start, l])} M${pointList([r, end])}"/>
          <polyline points="${pointList([l, r])}"/>` +
          [l, r].map((p) => `<circle cx="${p.x}" cy="${p.y}" r="4"/>`).join('');
        result.guides += `<path d="M${left * 200} 0 V30 M${right * 200} 0 V30"/>`;
        result.brief = format((right - left) * length) + ' ' + unit;
        result.detail = (edges.dark ? 'Dark insert width ' : 'Thickness ') + result.brief;
      }
      if (edges.threshold !== undefined) result.detail += ` · Threshold ${format(edges.threshold)}`;
    }
    result.detail += ` · Profile range ${format(min)} to ${format(max)}`;
    if (active) result.plot = values.map((v, i) => [(200 * i) / (values.length - 1), plotY(v)].join(',')).join(' ');
    return result;
  }

  const roi = region(shape, a, b, diameter);
  const center = project(roi),
    edge = project({ x: roi.x + roi.rx, y: roi.y + roi.ry });
  const rx = Math.abs(center.x - edge.x),
    ry = Math.abs(center.y - edge.y);
  result.geometry = roi.rectangle
    ? `<rect x="${center.x - rx}" y="${center.y - ry}" width="${2 * rx}" height="${2 * ry}"/>`
    : `<ellipse cx="${center.x}" cy="${center.y}" rx="${rx}" ry="${ry}"/>`;
  result.brief = format(roi.area) + ' ' + unit + '²';
  if (!active || preview) return result;
  const stats = statistics(plane, roi);
  const size = shape === 'Circle' ? `Ø ${format(2 * roi.rx)}` : `${format(2 * roi.rx)} × ${format(2 * roi.ry)}`;
  result.detail = `${size} ${unit} · Area ${result.brief} · `;
  if (stats.error !== undefined) result.detail += stats.error;
  else {
    result.min = stats.min;
    result.max = stats.max;
    result.detail +=
      `${stats.count} ${stats.count === 1 ? 'voxel' : 'voxels'} · Mean ${format(stats.mean)} · SD ${format(stats.sd)} · Min ${format(stats.min)} · Max ${format(stats.max)}` +
      (stats.skipped ? ` · ${stats.skipped} nonfinite skipped` : '');
  }
  return result;
}
