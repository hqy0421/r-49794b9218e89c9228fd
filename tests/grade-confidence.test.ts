import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Network, type Place, type Segment } from '../src/graph/network';
import { profiles, passability } from '../src/rules/passability';
import { assessGrade, classifyGrade } from '../src/rules/grade';
import { plan, planJourney } from '../src/journey/route';
import { begin, previewJourney, resume } from '../src/journey/session';
import { gradeConfidence, evaluateGrade, classifySlope } from '../src/rules/grade-confidence';
import { RegionSource, type Region } from '../src/pack/catalog';
import { toNetwork, type DeviceStorage } from '../src/pack/installed';

const at = Date.UTC(2025, 5, 16, 10);
const wheelchair = profiles[0]!;
const gentle = profiles[1]!;
const walker = profiles[2]!;

class MemoryStorage implements DeviceStorage {
  private readonly data = new Map<string, string>();
  async getItem(key: string) { return this.data.get(key) ?? null; }
  async setItem(key: string, value: string) { this.data.set(key, value); }
  async removeItem(key: string) { this.data.delete(key); }
}

function place(id: string, x = 0, y = 0, destination = false): Place {
  return { id, name: id, x, y, destination };
}

function segment(id: string, from: string, to: string, slope: number,
                 extra: Partial<Segment> = {}): Segment {
  return {
    id, name: id, from, to, metres: 100, slope, direction: 'both',
    surface: 'paved', crossing: 'none', broken: false, surveyedOn: '2025-06-10', ...extra,
  };
}

function networkWith(segments: Segment[], places: Place[] = [place('a', 0, 0, true), place('b', 100, 0), place('d', 200, 0, true)]): Network {
  return new Network(places, segments);
}

function forwardArc(network: Network, edgeId: string) {
  const edge = network.segments.get(edgeId)!;
  const arc = network.arcs(edge).find(candidate => candidate.direction === 'forward')!;
  return arc;
}

async function shippedRegion(id: 'riverside' | 'grove'): Promise<Region> {
  return (await new RegionSource().fetch(id)) as Region;
}

test('interval fully inside the limits is confirmed, including boundary equality', () => {
  const network = networkWith([segment('g', 'a', 'b', 2, { slopeError: 1 })]);
  assert.equal(classifyGrade(forwardArc(network, 'g'), wheelchair), 'confirmed');
  const exactLimit = networkWith([segment('ramp', 'a', 'b', 6)]);
  assert.equal(classifyGrade(forwardArc(exactLimit, 'ramp'), wheelchair), 'confirmed');
  const downhillBoundary = networkWith([segment('d', 'a', 'b', -7)]);
  assert.equal(classifyGrade(forwardArc(downhillBoundary, 'd'), wheelchair), 'confirmed');
});

test('an interval crossing a threshold is uncertain and reports the breached limit', () => {
  const uphill = networkWith([segment('u', 'a', 'b', 5, { slopeError: 2 })]);
  const verdict = assessGrade(forwardArc(uphill, 'u'), wheelchair);
  assert.equal(verdict.status, 'uncertain');
  assert.deepEqual([verdict.low, verdict.high], [3, 7]);
  assert.equal(verdict.breaches[0]?.side, 'uphill');
  assert.equal(verdict.breaches[0]?.worstExcess, 1);
  assert.match(verdict.evidence, /crosses the uphill limit of 6%/);

  // The threshold sits exactly at the interval edge but the interval extends
  // beyond it: still a crossing, not a confirmed pass.
  const edgeTouch = networkWith([segment('t', 'a', 'b', 7, { slopeError: 1 })]);
  assert.equal(classifyGrade(forwardArc(edgeTouch, 't'), wheelchair), 'uncertain');

  const downhill = networkWith([segment('d', 'a', 'b', -6, { slopeError: 2 })]);
  const downVerdict = assessGrade(forwardArc(downhill, 'd'), wheelchair);
  assert.equal(downVerdict.status, 'uncertain');
  assert.equal(downVerdict.breaches[0]?.side, 'downhill');
  assert.equal(downVerdict.breaches[0]?.limit, 7);
  assert.equal(downVerdict.breaches[0]?.worstExcess, 1);
});

test('an interval entirely beyond a limit is confirmed blocked', () => {
  const uphillBlocked = networkWith([segment('b', 'a', 'b', 10, { slopeError: 1 })]);
  const verdict = assessGrade(forwardArc(uphillBlocked, 'b'), wheelchair);
  assert.equal(verdict.status, 'blocked');
  assert.deepEqual([verdict.low, verdict.high], [9, 11]);
  assert.match(verdict.evidence, /whole interval/);

  const downhillBlocked = networkWith([segment('d', 'a', 'b', -9, { slopeError: 1 })]);
  assert.equal(classifyGrade(forwardArc(downhillBlocked, 'd'), wheelchair), 'blocked');

  // At the favorable endpoint exactly on the limit the interval still crosses.
  const touching = networkWith([segment('t', 'a', 'b', -8, { slopeError: 1 })]);
  assert.equal(classifyGrade(forwardArc(touching, 't'), wheelchair), 'uncertain');
});

test('reverse traversal re-judges the negated grade against the direction limits', () => {
  // Mapped grade -2% ± 2.5: forward (top->corner style) is a downhill reading
  // [-4.5, 0.5] that fits Gentleler [-5, 4]; reverse is +2% with interval
  // [-0.5, 4.5], crossing the Gentleler uphill limit 4.
  const network = networkWith([segment('court', 'a', 'b', -2, { slopeError: 2.5 })]);
  const edge = network.segments.get('court')!;
  const forward = network.arcs(edge).find(arc => arc.direction === 'forward')!;
  const reverse = network.arcs(edge).find(arc => arc.direction === 'reverse')!;
  assert.equal(assessGrade(forward, gentle).status, 'confirmed');
  const reverseVerdict = assessGrade(reverse, gentle);
  assert.equal(reverseVerdict.status, 'uncertain');
  assert.equal(reverseVerdict.measured, 2);
  assert.deepEqual([reverseVerdict.low, reverseVerdict.high], [-0.5, 4.5]);
  assert.equal(reverseVerdict.breaches[0]?.side, 'uphill');

  // Opposite asymmetry: +4% ± 1 crosses the Gentleler uphill limit forward
  // ([3,5] vs 4), while the reversed -4% interval [-5,-3] sits exactly inside
  // the downhill allowance of 5.
  const asymmetric = networkWith([segment('asym', 'a', 'b', 4, { slopeError: 1 })]);
  const asymEdge = asymmetric.segments.get('asym')!;
  assert.equal(assessGrade(asymmetric.arcs(asymEdge)[0]!, gentle).status, 'uncertain');
  assert.equal(assessGrade(asymmetric.arcs(asymEdge)[1]!, gentle).status, 'confirmed');

  // The wider wheelchair limits confirm both directions of the courtyard case.
  assert.equal(assessGrade(reverse, wheelchair).status, 'confirmed');
  assert.equal(assessGrade(forward, wheelchair).status, 'confirmed');
});

test('uncertain grade is not a hard block but a fully blocked grade is', () => {
  const uncertainNetwork = networkWith([segment('u', 'a', 'b', 5, { slopeError: 2 })]);
  const uncertainArc = forwardArc(uncertainNetwork, 'u');
  assert.equal(passability(uncertainArc, wheelchair, [], at).some(block => block.code === 'grade'), false);

  const blockedNetwork = networkWith([segment('b', 'a', 'b', 10)]);
  const blocks = passability(forwardArc(blockedNetwork, 'b'), wheelchair, [], at);
  assert.equal(blocks.some(block => block.code === 'grade'), true);
});

test('planJourney prioritizes a confirmed route and only offers uncertain when none exists', () => {
  // Direct A->D is a short uncertain crossing; the long A->B->D detour is all
  // confirmed. The confirmed detour must win.
  const network = networkWith([
    segment('fast', 'a', 'd', 5, { slopeError: 2, metres: 100 }),
    segment('long1', 'a', 'b', 1, { metres: 80 }),
    segment('long2', 'b', 'd', 1, { metres: 80 }),
  ]);
  const request = {
    regionId: 't', revision: 1, origin: { kind: 'place' as const, placeId: 'a' },
    destination: 'd', profile: wheelchair, observations: [], at,
  };
  const journey = planJourney(network, request);
  assert.equal(journey.kind, 'journey');
  if (journey.kind !== 'journey') throw new Error('expected journey');
  assert.ok(journey.confirmed);
  assert.equal(journey.uncertain, null);
  assert.deepEqual(journey.confirmed!.legs.map(leg => leg.arc.edge.id), ['long1', 'long2']);
  assert.equal(journey.confirmed!.confidence, 'confirmed');
  assert.equal(plan(network, request).kind, 'route');
});

test('with only an uncertain route the planner returns it annotated with risks and evidence', () => {
  const network = networkWith([segment('risky', 'a', 'd', 5, { slopeError: 2, metres: 120 })]);
  const request = {
    regionId: 't', revision: 1, origin: { kind: 'place' as const, placeId: 'a' },
    destination: 'd', profile: wheelchair, observations: [], at,
  };
  const journey = planJourney(network, request);
  assert.equal(journey.kind, 'journey');
  if (journey.kind !== 'journey') throw new Error('expected journey');
  assert.equal(journey.confirmed, null);
  const uncertain = journey.uncertain!;
  assert.equal(uncertain.confidence, 'uncertain');
  assert.equal(uncertain.risks.length, 1);
  assert.equal(uncertain.risks[0]!.assessment.status, 'uncertain');
  assert.match(uncertain.risks[0]!.assessment.evidence, /uphill limit/);
  assert.deepEqual(uncertain.legs.map(leg => leg.grade.status), ['uncertain']);

  // The plain planner still surfaces the candidate (UI gates the Start action).
  const result = plan(network, request);
  assert.equal(result.kind, 'route');
  if (result.kind === 'route') assert.equal(result.confidence, 'uncertain');

  // Explicit adoption plans the tolerant graph directly.
  const adopted = plan(network, request, { allowUncertain: true });
  assert.equal(adopted.kind, 'route');
});

test('a confirmed-blocked grade disconnects the route and is reported with its verdict', () => {
  const network = networkWith([segment('steep', 'a', 'd', 10, { metres: 120 })]);
  const request = {
    regionId: 't', revision: 1, origin: { kind: 'place' as const, placeId: 'a' },
    destination: 'd', profile: wheelchair, observations: [], at,
  };
  const result = plan(network, request);
  assert.equal(result.kind, 'unavailable');
  if (result.kind !== 'unavailable') throw new Error('expected unavailable');
  assert.equal(result.cause, 'disconnected');
  const gradeRow = result.blocked.find(row => row.arc.edge.id === 'steep')!;
  assert.ok(gradeRow.reasons.some(reason => reason.code === 'grade'));
  assert.equal(gradeRow.grade?.status, 'blocked');
});

test('active field observations remain hard blocks even on grade-uncertain arcs', async () => {
  const { FieldLog } = await import('../src/field/observations');
  const storage = new MemoryStorage();
  const region: Region = {
    id: 't', revision: 1, name: 'T',
    places: [place('a', 0, 0, true), place('d', 100, 0, true)],
    segments: [segment('risky', 'a', 'd', 5, { slopeError: 2 })],
  };
  const field = new FieldLog(storage);
  const records = await field.add(region, { edgeId: 'risky', note: 'Barrier', startsAt: at, endsAt: at + 900_000 });
  const network = toNetwork(region);
  const journey = previewJourney(region, network, 'a', 'd', wheelchair, records, at);
  assert.equal(journey.kind, 'unavailable');
  if (journey.kind !== 'unavailable') throw new Error('expected unavailable');
  assert.ok(journey.blocked.some(row => row.reasons.some(reason => reason.code === 'observation')));
});

test('shipped Riverside keeps the confirmed ramp route for wheelchair and offers the meadow route as uncertain for Gentleler', async () => {
  const region = await shippedRegion('riverside');
  const network = toNetwork(region);
  const journey = previewJourney(region, network, 'station', 'library', wheelchair, [], at);
  assert.equal(journey.kind, 'journey');
  if (journey.kind !== 'journey') throw new Error('expected journey');
  assert.ok(journey.confirmed);
  assert.deepEqual(journey.confirmed!.legs.map(leg => leg.arc.edge.id + '/' + leg.arc.direction),
    ['platform/forward', 'ramp/forward', 'library-walk/forward']);
  assert.equal(journey.confirmed!.metres, 109);

  const gentleJourney = previewJourney(region, network, 'station', 'library', gentle, [], at);
  assert.equal(gentleJourney.kind, 'journey');
  if (gentleJourney.kind !== 'journey') throw new Error('expected journey');
  assert.equal(gentleJourney.confirmed, null);
  const uncertain = gentleJourney.uncertain!;
  assert.deepEqual(uncertain.legs.map(leg => leg.arc.edge.id + '/' + leg.arc.direction),
    ['meadow-walk/forward', 'greenway/forward', 'crossing/forward']);
  assert.deepEqual(uncertain.risks.map(risk => risk.arc.edge.id), ['meadow-walk']);

  // Reverse of the same meadow segment is re-judged and is confirmed for Gentleler.
  const reverseJourney = previewJourney(region, network, 'library', 'station', gentle, [], at);
  if (reverseJourney.kind !== 'journey') throw new Error('expected journey');
  assert.ok(reverseJourney.confirmed);
  assert.deepEqual(reverseJourney.confirmed!.legs.map(leg => leg.arc.edge.id + '/' + leg.arc.direction),
    ['crossing/reverse', 'greenway/reverse', 'meadow-walk/reverse']);
  const meadowReverse = reverseJourney.confirmed!.legs.find(leg => leg.arc.edge.id === 'meadow-walk')!;
  assert.equal(meadowReverse.grade.status, 'confirmed');
});

test('shipped catalogue exercises all three classes and every arc classifies without throwing', async () => {
  for (const id of ['riverside', 'grove'] as const) {
    const region = await shippedRegion(id);
    const network = toNetwork(region);
    for (const profile of profiles) {
      for (const edge of region.segments) {
        for (const arc of network.arcs(edge)) {
          const verdict = assessGrade(arc, profile);
          assert.ok(['confirmed', 'uncertain', 'blocked'].includes(verdict.status));
          assert.ok(verdict.evidence.length > 0);
          assert.ok(Number.isFinite(verdict.low) && Number.isFinite(verdict.high));
        }
      }
    }
  }

  const riverside = await shippedRegion('riverside');
  const riverNetwork = toNetwork(riverside);
  const meadowForward = forwardArc(riverNetwork, 'meadow-walk');
  assert.equal(assessGrade(meadowForward, gentle).status, 'uncertain');
  assert.equal(assessGrade(meadowForward, wheelchair).status, 'confirmed');
  const courtyardReverse = riverNetwork.arcs(riverNetwork.segments.get('courtyard')!)
    .find(arc => arc.direction === 'reverse')!;
  assert.equal(assessGrade(courtyardReverse, gentle).status, 'uncertain');
  const rampForward = forwardArc(riverNetwork, 'ramp');
  assert.equal(assessGrade(rampForward, wheelchair).status, 'confirmed');
  assert.equal(assessGrade(rampForward, gentle).status, 'blocked');

  const grove = await shippedRegion('grove');
  const groveNetwork = toNetwork(grove);
  assert.equal(assessGrade(forwardArc(groveNetwork, 'pond-rise'), walker).status, 'blocked');
  assert.equal(assessGrade(forwardArc(groveNetwork, 'fir-walk'), gentle).status, 'uncertain');
});

test('an adopted uncertain walk keeps the tolerant graph across resume', async () => {
  const region: Region = {
    id: 't', revision: 1, name: 'T',
    places: [place('a', 0, 0, true), place('d', 100, 0, true)],
    segments: [segment('risky', 'a', 'd', 5, { slopeError: 2, metres: 120 })],
  };
  const network = toNetwork(region);
  const planned = plan(network, {
    regionId: 't', revision: 1, origin: { kind: 'place', placeId: 'a' },
    destination: 'd', profile: wheelchair, observations: [], at,
  });
  assert.equal(planned.kind, 'route');
  const guidance = begin(planned);
  assert.equal(guidance.confidence, 'uncertain');
  const resumed = resume(region, network, guidance, wheelchair, [], at);
  assert.equal(resumed.kind, 'route');
  if (resumed.kind === 'route') assert.equal(resumed.confidence, 'uncertain');
});

test('the grade-confidence entry point exposes working aliases', () => {
  const network = networkWith([segment('u', 'a', 'b', 5, { slopeError: 2 })]);
  const arc = forwardArc(network, 'u');
  assert.equal(gradeConfidence(arc, wheelchair), 'uncertain');
  assert.equal(classifySlope(arc, wheelchair), 'uncertain');
  assert.equal(evaluateGrade(arc, wheelchair).status, 'uncertain');
});
