import type { MrHeader } from './types';

export const dimension = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

// (0018,1310) holds frequency rows/columns followed by phase rows/columns.
export const acquisitionAxis = (matrix: readonly number[] | null | undefined, axis: 'frequency' | 'phase') => {
  if (matrix?.length !== 4) return null;
  const offset = axis === 'frequency' ? 0 : 2;
  const a = matrix[offset], b = matrix[offset + 1];
  return a === 0 && dimension(b) ? b : b === 0 && dimension(a) ? a : null;
};

export const encodingSteps = (m?: MrHeader) => ({
  frequency: m?.frequencySteps ?? acquisitionAxis(m?.acquisitionMatrix, 'frequency'),
  phase: m?.phaseSteps ?? acquisitionAxis(m?.acquisitionMatrix, 'phase'),
});

export const sequenceNames = (mr?: MrHeader) =>
  [...new Set([mr?.sequenceName, mr?.pulseSequenceName].filter(Boolean))].join(', ');
