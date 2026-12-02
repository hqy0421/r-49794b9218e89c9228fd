import type { Network } from '../graph/network';
import type { Region } from '../pack/catalog';
import { forRegion, type Observation } from '../field/observations';
import { locate, type Fix, type Position } from '../locate/project';
import type { Profile } from '../rules/passability';
import {
  plan,
  planJourney,
  type JourneyOutcome,
  type PlanOptions,
  type Route,
  type RouteConfidence,
  type RouteResult,
} from './route';

export type Guidance = {
  regionId: string;
  revision: number;
  destination: string;
  position: Position;
  fix: Fix | null;
  /** Confidence tier of the route the walk was started from. */
  confidence: RouteConfidence;
};

export function begin(route: Route): Guidance {
  return {
    regionId: route.regionId, revision: route.revision, destination: route.destination,
    position: route.origin, fix: null, confidence: route.confidence,
  };
}

export function relocate(network: Network, guidance: Guidance, fix: Fix): Guidance {
  return { ...guidance, fix, position: locate(network, fix) };
}

function requestFor(region: Region, origin: Position, destination: string,
                   profile: Profile, records: readonly Observation[], at: number) {
  return {
    regionId: region.id, revision: region.revision, origin, destination, profile,
    observations: forRegion(records, region), at,
  };
}

export function preview(region: Region, network: Network, origin: string, destination: string,
                        profile: Profile, records: readonly Observation[], at: number): RouteResult {
  return plan(network, requestFor(region, { kind: 'place', placeId: origin }, destination, profile, records, at));
}

export function resume(region: Region, network: Network, guidance: Guidance,
                       profile: Profile, records: readonly Observation[], at: number,
                       options: PlanOptions = {}): RouteResult {
  if (guidance.regionId !== region.id || guidance.revision !== region.revision) {
    return { kind: 'unavailable', cause: 'location', blocked: [] };
  }
  return plan(network, requestFor(region, guidance.position, guidance.destination, profile, records, at),
    { allowUncertain: options.allowUncertain ?? guidance.confidence === 'uncertain' });
}

/**
 * Planning-screen entry point: returns the shortest confirmed route when one
 * exists, otherwise the shortest uncertain candidate with its risk evidence.
 */
export function previewJourney(region: Region, network: Network, origin: string, destination: string,
                               profile: Profile, records: readonly Observation[], at: number): JourneyOutcome {
  return planJourney(network, requestFor(region, { kind: 'place', placeId: origin }, destination, profile, records, at));
}

/**
 * Walk-screen entry point. A walk started from an explicitly adopted uncertain
 * route keeps the tolerant graph across relocations; confirmed walks stay
 * confirmed-first.
 */
export function resumeJourney(region: Region, network: Network, guidance: Guidance,
                              profile: Profile, records: readonly Observation[], at: number,
                              options: PlanOptions = {}): JourneyOutcome {
  if (guidance.regionId !== region.id || guidance.revision !== region.revision) {
    return { kind: 'unavailable', cause: 'location', blocked: [] };
  }
  const result = plan(network, requestFor(region, guidance.position, guidance.destination, profile, records, at),
    { allowUncertain: options.allowUncertain ?? guidance.confidence === 'uncertain' });
  if (result.kind === 'unavailable') return result;
  return {
    kind: 'journey',
    confirmed: result.confidence === 'confirmed' ? result : null,
    uncertain: result.confidence === 'uncertain' ? result : null,
  };
}
