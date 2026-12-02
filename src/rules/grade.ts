import type { Arc, Segment } from '../graph/network';
import type { Profile } from './passability';

/**
 * Three-way grade confidence for one arc traversal under one profile.
 *
 * The surveyed grade is a measurement with an interval of possible true
 * grades. The profile allows signed travel grades in
 * `[-maxDownhill, +maxUphill]` (positive means uphill in the travel
 * direction).
 *
 * - `confirmed`: the whole measurement interval lies inside the limits.
 * - `uncertain`: the interval crosses (or touches) a limit, so some possible
 *   true grades pass and others do not.
 * - `blocked`: the whole interval lies beyond a limit; even the most favorable
 *   reading violates it.
 */
export type GradeStatus = 'confirmed' | 'uncertain' | 'blocked';

export type GradeBreach = {
  /** Which travel-direction limit the interval reaches beyond. */
  side: 'uphill' | 'downhill';
  /** The signed boundary in travel-direction grade coordinates. */
  boundary: number;
  /** Profile limit magnitude (percentage points), e.g. maxUphill. */
  limit: number;
  /** Largest violation inside the interval, in percentage points. */
  worstExcess: number;
};

export type GradeVerdict = {
  status: GradeStatus;
  /** Signed measured grade in the arc's travel direction (percent). */
  measured: number;
  /** Symmetric half-width actually applied, in percentage points. */
  error: number;
  /** Measurement interval in travel-direction signed grade coordinates. */
  low: number;
  high: number;
  /** Allowed signed interval for this arc/profile. */
  allowedLow: number;
  allowedHigh: number;
  breaches: GradeBreach[];
  /** Human-readable observation basis, suitable for tests and the UI. */
  evidence: string;
};

const EPS = 1e-9;

export function formatGrade(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonNegativeError(value: unknown): number {
  const n = finiteNumber(value);
  return n !== null && n >= 0 && n <= 100 ? n : 0;
}

/**
 * Reads the mapped-forward measurement interval of a segment.
 *
 * The primary representation is the symmetric `slopeError` (± percentage
 * points around `slope`). Explicit endpoint fields and a few descriptive
 * aliases are also accepted so survey imports can carry either shape.
 * The returned interval is always in the segment's mapped-forward sign
 * convention (`Segment.slope`).
 */
export function mappedGradeInterval(edge: Segment): { low: number; high: number; error: number } {
  const record = edge as unknown as Record<string, unknown>;
  const explicitLow = finiteNumber(record.slopeLow ?? record.slopeMin ?? record.gradeLow ?? record.gradeMin);
  const explicitHigh = finiteNumber(record.slopeHigh ?? record.slopeMax ?? record.gradeHigh ?? record.gradeMax);
  const range = record.slopeRange as unknown;
  if (Array.isArray(range) && range.length === 2) {
    const [a, b] = range as unknown[];
    const lo = finiteNumber(a);
    const hi = finiteNumber(b);
    if (lo !== null && hi !== null) {
      return { low: Math.min(lo, hi), high: Math.max(lo, hi), error: 0 };
    }
  }
  if (range && typeof range === 'object') {
    const r = range as Record<string, unknown>;
    const lo = finiteNumber(r.low ?? r.min ?? r.from);
    const hi = finiteNumber(r.high ?? r.max ?? r.to);
    if (lo !== null && hi !== null) {
      return { low: Math.min(lo, hi), high: Math.max(lo, hi), error: 0 };
    }
  }
  if (explicitLow !== null && explicitHigh !== null) {
    return { low: Math.min(explicitLow, explicitHigh), high: Math.max(explicitLow, explicitHigh), error: 0 };
  }
  const error = nonNegativeError(
    record.slopeError ?? record.gradeError ?? record.slopeUncertainty ??
      record.gradeUncertainty ?? record.slopeTolerance ?? record.gradeTolerance ??
      record.slopeAccuracy ?? record.slopeMargin ?? record.gradeMargin ?? record.accuracy,
  );
  return { low: edge.slope - error, high: edge.slope + error, error };
}

/**
 * Measurement interval in the arc's travel direction.
 * Forward arcs keep the mapped interval; reverse arcs negate and swap it,
 * because grades are signed in the mapped direction and negate on reverse.
 */
export function arcGradeInterval(arc: Arc): { low: number; high: number } {
  const mapped = mappedGradeInterval(arc.edge);
  if (arc.direction === 'forward') return { low: mapped.low, high: mapped.high };
  return { low: -mapped.high, high: -mapped.low };
}

function buildEvidence(status: GradeStatus, verdict: Omit<GradeVerdict, 'evidence' | 'status'>): string {
  const interval = `${formatGrade(verdict.low)}–${formatGrade(verdict.high)}%`;
  const limits = `uphill ${formatGrade(verdict.allowedHigh)}% / downhill ${formatGrade(-verdict.allowedLow)}%`;
  if (status === 'confirmed') {
    return verdict.error > 0
      ? `Measurement interval ${interval} is entirely within the ${limits} limits.`
      : `Measured grade ${formatGrade(verdict.measured)}% is within the ${limits} limits.`;
  }
  if (status === 'blocked') {
    const breach = verdict.breaches[0];
    const side = breach?.side === 'downhill' ? 'downhill' : 'uphill';
    const limit = breach ? formatGrade(breach.limit) : formatGrade(side === 'downhill' ? -verdict.allowedLow : verdict.allowedHigh);
    const excess = breach ? formatGrade(breach.worstExcess) : '0';
    return `The whole interval ${interval} lies beyond the ${side} limit of ${limit}%; the most favorable reading still exceeds it by ${excess} percentage points.`;
  }
  const parts = verdict.breaches.map(breach => {
    const side = breach.side;
    const limit = formatGrade(breach.limit);
    return `crosses the ${side} limit of ${limit}% (worst-case overrun ${formatGrade(breach.worstExcess)} pp)`;
  });
  return `Measurement interval ${interval} ${parts.join(' and ')}; the true grade may pass or fail this profile. Limits: ${limits}.`;
}

/**
 * Classifies one arc against a profile's uphill/downhill limits using the
 * segment's measurement interval. Reverse arcs are re-evaluated from the
 * negated reverse grade with the same profile's direction-specific limits.
 */
export function assessGrade(arc: Arc, profile: Profile): GradeVerdict {
  const { low, high } = arcGradeInterval(arc);
  const error = mappedGradeInterval(arc.edge).error;
  const allowedLow = -profile.maxDownhill;
  const allowedHigh = profile.maxUphill;
  const breaches: GradeBreach[] = [];

  if (high > allowedHigh + EPS) {
    breaches.push({
      side: 'uphill', boundary: allowedHigh, limit: profile.maxUphill,
      worstExcess: Math.max(0, high - allowedHigh),
    });
  }
  if (low < allowedLow - EPS) {
    breaches.push({
      side: 'downhill', boundary: allowedLow, limit: profile.maxDownhill,
      worstExcess: Math.max(0, allowedLow - low),
    });
  }

  let status: GradeStatus;
  if (breaches.length === 0) {
    status = 'confirmed';
  } else if (low > allowedHigh + EPS || high < allowedLow - EPS) {
    status = 'blocked';
  } else {
    status = 'uncertain';
  }

  const base = { measured: arc.slope, error, low, high, allowedLow, allowedHigh, breaches };
  return { ...base, status, evidence: buildEvidence(status, base) };
}

/** Convenience wrapper returning just the three-way status. */
export function classifyGrade(arc: Arc, profile: Profile): GradeStatus {
  return assessGrade(arc, profile).status;
}

// Common alias names for the same classification entry points.
export const evaluateGrade = assessGrade;
export const assessSlope = assessGrade;
export const gradeConfidence = classifyGrade;
export const gradeStatus = classifyGrade;
export const classifySlope = classifyGrade;

export const GRADE_STATUS_LABELS: Record<GradeStatus, string> = {
  confirmed: 'Confirmed passable',
  uncertain: 'Uncertain grade',
  blocked: 'Confirmed blocked',
};
