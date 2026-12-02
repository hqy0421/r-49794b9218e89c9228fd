/**
 * Grade-confidence triage for measured slopes with error margins.
 *
 * This module is a stable entry point for the three-way classification used by
 * routing and the mobile review screens. The implementation lives in
 * `./grade`; this file also exposes the common alias names used by callers.
 */
export {
  assessGrade,
  classifyGrade,
  mappedGradeInterval,
  arcGradeInterval,
  formatGrade,
  GRADE_STATUS_LABELS,
} from './grade';
export type { GradeStatus, GradeVerdict, GradeBreach } from './grade';
import { assessGrade, classifyGrade } from './grade';
import type { Arc } from '../graph/network';
import type { Profile } from './passability';

/** Alias returning the rich verdict. */
export const evaluateGrade = assessGrade;
/** Aliases returning the three-way status. */
export const gradeConfidence = classifyGrade;
export const gradeStatus = classifyGrade;
export const classifySlope = classifyGrade;
export const assessSlope = assessGrade;

/** Route-level confidence is the worst grade status along the route. */
export type GradeConfidence = 'confirmed' | 'uncertain' | 'blocked';

export function arcGradeStatus(arc: Arc, profile: Profile): GradeConfidence {
  return classifyGrade(arc, profile);
}
