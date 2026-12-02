import type { Arc, Network } from '../graph/network';
import type { Observation } from '../field/observations';
import type { Position } from '../locate/project';
import { assessGrade, type GradeVerdict } from '../rules/grade';
import { passability, type Block, type Profile } from '../rules/passability';

export type Leg = {
  arc: Arc;
  metres: number;
  fromFraction: number;
  toFraction: number;
  /** Direction-aware three-way grade verdict for this leg. */
  grade: GradeVerdict;
};
export type BlockedArc = { arc: Arc; reasons: Block[]; grade?: GradeVerdict };
export type RouteConfidence = 'confirmed' | 'uncertain';
export type GradeRisk = { arc: Arc; assessment: GradeVerdict };
export type Route = {
  kind: 'route';
  regionId: string;
  revision: number;
  origin: Position;
  destination: string;
  profile: Profile;
  evaluatedAt: number;
  legs: Leg[];
  metres: number;
  /**
   * `confirmed` when every leg's whole measurement interval is inside the
   * profile limits; `uncertain` when at least one leg crosses a grade limit.
   */
  confidence: RouteConfidence;
  /** Grade verdicts for the uncertain legs, with the observation evidence. */
  risks: GradeRisk[];
};
export type NoRoute = {
  kind: 'unavailable';
  cause: 'location' | 'blocked-position' | 'disconnected';
  blocked: BlockedArc[];
};
export type RouteResult = Route | NoRoute;
export type JourneyOutcome =
  | { kind: 'journey'; confirmed: Route | null; uncertain: Route | null }
  | NoRoute;
export type PlanOptions = {
  /**
   * Allow arcs whose grade interval crosses a limit (user explicitly accepted
   * the uncertain route). Confirmed-grade-blocked arcs stay excluded.
   */
  allowUncertain?: boolean;
};
export type Request = {
  regionId: string;
  revision: number;
  origin: Position;
  destination: string;
  profile: Profile;
  observations: readonly Observation[];
  at: number;
};

type Label = { node: string; metres: number; previous?: Label; leg?: Leg };
type SearchMode = 'confirmed' | 'tolerant';
type SearchResult = { route?: Route; cause?: NoRoute['cause']; blocked: BlockedArc[] };

function legFor(arc: Arc, from: number, grade: GradeVerdict): Leg {
  const to = arc.direction === 'forward' ? 1 : 0;
  return { arc, fromFraction: from, toFraction: to,
    metres: Math.abs(to - from) * arc.edge.metres, grade };
}

function buildRoute(request: Request, legs: Leg[], metres: number): Route {
  const risks: GradeRisk[] = legs
    .filter(leg => leg.grade.status === 'uncertain')
    .map(leg => ({ arc: leg.arc, assessment: leg.grade }));
  return {
    kind: 'route', regionId: request.regionId, revision: request.revision,
    origin: request.origin, destination: request.destination, profile: request.profile,
    evaluatedAt: request.at, legs, metres,
    confidence: risks.length > 0 ? 'uncertain' : 'confirmed', risks,
  };
}

/**
 * Runs the shortest-legal-path search in one confidence mode.
 *
 * - `confirmed`: only hard-restriction-free arcs whose grade interval is
 *   entirely within the profile limits are traversable.
 * - `tolerant`: grade-uncertain arcs are also traversable (the caller has not
 *   yet been asked to accept them); intervals fully beyond a limit remain hard
 *   grade blocks via `passability`.
 */
function runSearch(network: Network, request: Request, mode: SearchMode): SearchResult {
  const { origin, destination, profile, at } = request;
  const observations = request.observations.filter(row =>
    row.regionId === request.regionId && row.revision === request.revision);
  const blocked = new Map<string, BlockedArc>();
  const pending = new Map<string, Label>();

  function canTravel(arc: Arc): boolean {
    const reasons = passability(arc, profile, observations, at);
    const grade = assessGrade(arc, profile);
    if (reasons.length > 0) {
      blocked.set(arc.edge.id + '/' + arc.direction, { arc, reasons, grade });
      return false;
    }
    if (mode === 'confirmed' && grade.status !== 'confirmed') return false;
    return true;
  }

  function startFromSegment(): void {
    if (origin.kind !== 'segment') return;
    const edge = network.segments.get(origin.edgeId);
    if (!edge || !Number.isFinite(origin.fraction) || origin.fraction <= 0 || origin.fraction >= 1) return;
    for (const arc of network.arcs(edge)) {
      if (!canTravel(arc)) continue;
      const grade = assessGrade(arc, profile);
      const leg = legFor(arc, origin.fraction, grade);
      pending.set(arc.to, { node: arc.to, metres: leg.metres, leg });
    }
  }

  if (origin.kind === 'lost' || !network.places.has(destination)) {
    return { cause: 'location', blocked: [] };
  }
  if (origin.kind === 'place' && network.places.has(origin.placeId)) {
    pending.set(origin.placeId, { node: origin.placeId, metres: 0 });
  }
  startFromSegment();
  if (pending.size === 0) {
    return { cause: blocked.size ? 'blocked-position' : 'location', blocked: [...blocked.values()] };
  }

  const settled = new Set<string>();
  while (pending.size > 0) {
    let current: Label | undefined;
    for (const candidate of pending.values()) {
      if (!current || candidate.metres < current.metres ||
          (candidate.metres === current.metres && candidate.node < current.node)) current = candidate;
    }
    if (!current) break;
    if (current.node === destination) {
      const legs: Leg[] = [];
      for (let cursor: Label | undefined = current; cursor?.leg; cursor = cursor.previous) legs.push(cursor.leg);
      const ordered = legs.reverse();
      return { route: buildRoute(request, ordered, current.metres), blocked: [...blocked.values()] };
    }

    pending.delete(current.node);
    settled.add(current.node);
    for (const arc of network.outgoing(current.node)) {
      if (settled.has(arc.to) || !canTravel(arc)) continue;
      const grade = assessGrade(arc, profile);
      const leg = legFor(arc, arc.direction === 'forward' ? 0 : 1, grade);
      const metres = current.metres + leg.metres;
      if (metres < (pending.get(arc.to)?.metres ?? Infinity)) {
        pending.set(arc.to, { node: arc.to, metres, previous: current, leg });
      }
    }
  }
  return { cause: 'disconnected', blocked: [...blocked.values()] };
}

/**
 * Plans with the product priority: a shortest fully-confirmed route wins.
 * When none exists, the shortest route that may use grade-uncertain arcs is
 * returned separately as `uncertain` (with its risk evidence) so the caller
 * can present it for an explicit user decision instead of auto-starting it.
 */
export function planJourney(network: Network, request: Request): JourneyOutcome {
  const confirmedSearch = runSearch(network, request, 'confirmed');
  if (confirmedSearch.route) {
    return { kind: 'journey', confirmed: confirmedSearch.route, uncertain: null };
  }
  const tolerantSearch = runSearch(network, request, 'tolerant');
  if (tolerantSearch.route) {
    return { kind: 'journey', confirmed: null, uncertain: tolerantSearch.route };
  }
  return { kind: 'unavailable', cause: tolerantSearch.cause ?? 'disconnected', blocked: tolerantSearch.blocked };
}

/**
 * Backward-compatible single-result planner.
 *
 * With the default options it applies confirmed-first priority and falls back
 * to the best uncertain route (annotated with `confidence`/`risks`). Pass
 * `allowUncertain: true` after the user has adopted an uncertain route to plan
 * in the tolerant graph directly.
 */
export function plan(network: Network, request: Request, options: PlanOptions = {}): RouteResult {
  if (options.allowUncertain) {
    const search = runSearch(network, request, 'tolerant');
    if (search.route) return search.route;
    return { kind: 'unavailable', cause: search.cause ?? 'disconnected', blocked: search.blocked };
  }
  const journey = planJourney(network, request);
  if (journey.kind === 'unavailable') return journey;
  if (journey.confirmed) return journey.confirmed;
  if (journey.uncertain) return journey.uncertain;
  return { kind: 'unavailable', cause: 'disconnected', blocked: [] };
}

/** Summarizes the grade confidence of a planned route. */
export function routeGradeSummary(route: Route): {
  confidence: RouteConfidence;
  uncertainCount: number;
  confirmedCount: number;
  risks: GradeRisk[];
} {
  return {
    confidence: route.confidence,
    uncertainCount: route.risks.length,
    confirmedCount: route.legs.length - route.risks.length,
    risks: route.risks,
  };
}
