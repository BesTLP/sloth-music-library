import { books, lessons } from '../data/library';
import { buildBookSpec, buildLessonSpec } from './bookDimensions';
import type { PhysicalBookSpec } from '../types';

export function buildBookDimensionsMap(): {
  scoreSpecs: Map<string, PhysicalBookSpec>;
  historySpecs: Map<string, PhysicalBookSpec>;
} {
  const scoreSpecs = new Map<string, PhysicalBookSpec>();
  for (const b of books) {
    scoreSpecs.set(b.id, buildBookSpec(b));
  }
  const historySpecs = new Map<string, PhysicalBookSpec>();
  for (const l of lessons) {
    historySpecs.set(l.id, buildLessonSpec(l));
  }
  return { scoreSpecs, historySpecs };
}
