import type { Arc } from '../graph/network';
import type { Observation } from '../field/observations';
import { assessGrade } from './grade';

export type { GradeStatus, GradeVerdict, GradeBreach } from './grade';
export {
  assessGrade,
  classifyGrade,
  evaluateGrade,
  assessSlope,
  gradeConfidence,
  gradeStatus,
  classifySlope,
  mappedGradeInterval,
  arcGradeInterval,
  formatGrade,
  GRADE_STATUS_LABELS,
} from './grade';

export type Profile = {
  id: string;
  label: string;
  maxUphill: number;
  maxDownhill: number;
  allowLoose: boolean;
  signalOnly: boolean;
};

export const profiles: readonly Profile[] = [
  { id: 'wheelchair', label: 'Manual wheelchair', maxUphill: 6, maxDownhill: 7, allowLoose: false, signalOnly: true },
  { id: 'gentle', label: 'Gentler slopes', maxUphill: 4, maxDownhill: 5, allowLoose: false, signalOnly: true },
  { id: 'walker', label: 'Walking aid', maxUphill: 8, maxDownhill: 8, allowLoose: true, signalOnly: false },
];

export type BlockCode = 'break' | 'grade' | 'surface' | 'crossing' | 'observation';
export type Block = { code: BlockCode; message: string; observationId?: string };

export function active(observation: Observation, at: number): boolean {
  return observation.startsAt <= at && at < observation.endsAt;
}

/**
 * Hard restrictions for one arc. Grade uncertainty is triaged separately by
 * `assessGrade`: only an interval that is entirely beyond a limit produces a
 * hard `grade` block. An interval that crosses a limit is `uncertain` and is
 * routed as a reviewable candidate rather than silently rejected or accepted.
 */
export function passability(arc: Arc, profile: Profile, observations: readonly Observation[], at: number): Block[] {
  const { edge } = arc;
  const blocks: Block[] = [];
  if (edge.broken) blocks.push({ code: 'break', message: 'A physical break interrupts this segment.' });
  if (assessGrade(arc, profile).status === 'blocked') {
    blocks.push({ code: 'grade', message: 'The grade in this direction exceeds the selected limit.' });
  }
  if (edge.surface === 'loose' && !profile.allowLoose) {
    blocks.push({ code: 'surface', message: 'The current profile excludes loose surfaces.' });
  }
  if (edge.crossing === 'marked' && profile.signalOnly) {
    blocks.push({ code: 'crossing', message: 'This crossing has no signal.' });
  }
  for (const observation of observations) {
    if (observation.edgeId === edge.id && active(observation, at)) {
      blocks.push({ code: 'observation', message: observation.note, observationId: observation.id });
    }
  }
  return blocks;
}
