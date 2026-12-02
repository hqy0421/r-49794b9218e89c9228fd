import type { Place, Segment } from '../graph/network';

export type Region = {
  id: string;
  revision: number;
  name: string;
  places: Place[];
  segments: Segment[];
};
export type CatalogueEntry = Pick<Region, 'id' | 'revision' | 'name'>;

function place(id: string, name: string, x: number, y: number, destination = false): Place {
  return { id, name, x, y, destination };
}

function segment(id: string, name: string, from: string, to: string, metres: number,
                 overrides: Partial<Segment> = {}): Segment {
  return {
    id, name, from, to, metres, slope: 0, direction: 'both', surface: 'paved',
    crossing: 'none', broken: false, surveyedOn: '2025-06-10', ...overrides,
  };
}

const riverside: Region = {
  id: 'riverside',
  revision: 1,
  name: 'Riverside',
  places: [
    place('station', 'Tram stop', 10, 88, true),
    place('foot', 'Foot of ramp', 38, 88),
    place('top', 'Upper landing', 70, 63),
    place('library', 'Library', 110, 63, true),
    place('meadow', 'Meadow bend', 26, 37),
    place('market', 'Market', 100, 16, true),
    place('corner', 'Signal corner', 69, 28),
    place('stairs', 'Canal landing', 110, 92),
  ],
  segments: [
    segment('platform', 'Platform walk', 'station', 'foot', 28, { slope: 2, slopeError: 0.5 }),
    // The ramp is surveyed at the wheelchair uphill limit (6%) with no
    // reported error: equality is permitted, so it stays confirmed there.
    segment('ramp', 'East ramp', 'foot', 'top', 41, { slope: 6, direction: 'forward' }),
    segment('library-walk', 'Library walk', 'top', 'library', 40, { slope: 0, slopeError: 0.5 }),
    // ±1.5 pp around 3% gives [1.5, 4.5]%: inside the wheelchair limit (6) but
    // crosses the Gentler uphill limit (4). Reverse it is a 3% downhill reading
    // with interval [-4.5, -1.5], inside the Gentler downhill limit (5).
    segment('meadow-walk', 'Meadow walk', 'station', 'meadow', 64, { slope: 3, slopeError: 1.5 }),
    segment('greenway', 'Greenway', 'meadow', 'corner', 53, { surface: 'firm', slope: 2, slopeError: 1 }),
    segment('crossing', 'Library crossing', 'corner', 'library', 56, { crossing: 'signal' }),
    segment('market-walk', 'Market link', 'corner', 'market', 34, { slope: 3, slopeError: 0.5 }),
    // Mapped grade is -2% (downhill toward Upper landing). With ±2.5 pp the
    // forward interval [-4.5, 0.5] is confirmed for Gentler, while the reverse
    // uphill interval [-0.5, 4.5] crosses the 4% uphill limit.
    segment('courtyard', 'Courtyard path', 'top', 'corner', 37, { surface: 'firm', slope: -2, slopeError: 2.5 }),
    segment('canal-path', 'Canal path', 'foot', 'stairs', 74, { surface: 'loose', slope: 0, slopeError: 1 }),
    segment('canal-break', 'Canal steps', 'stairs', 'library', 31, { broken: true }),
    segment('market-crossing', 'Market crossing', 'market', 'library', 52, { crossing: 'marked' }),
  ],
};

const grove: Region = {
  id: 'grove',
  revision: 1,
  name: 'Pine Grove',
  places: [
    place('entrance', 'Grove entrance', 12, 82, true),
    place('pond', 'Pond lookout', 60, 80, true),
    place('shelter', 'Picnic shelter', 101, 19, true),
    place('bend', 'Fir bend', 28, 23),
  ],
  segments: [
    segment('pond-path', 'Pond path', 'entrance', 'pond', 49, { surface: 'firm', slope: 0, slopeError: 0.5 }),
    // Even the favorable end of [8.5, 9.5]% is above every profile's uphill
    // limit (Walking aid allows 8): a confirmed blocked grade.
    segment('pond-rise', 'Pond rise', 'pond', 'shelter', 76, { slope: 9, slopeError: 0.5 }),
    segment('fir-walk', 'Fir walk', 'entrance', 'bend', 63, { slope: 3, slopeError: 1.5 }),
    segment('upper-loop', 'Upper loop', 'bend', 'shelter', 79, { slope: 2, slopeError: 1 }),
  ],
};

export class RegionSource {
  constructor(private readonly regions: Region[] = [riverside, grove]) {}

  list(): CatalogueEntry[] {
    return this.regions.map(({ id, revision, name }) => ({ id, revision, name }));
  }

  async fetch(id: string): Promise<unknown> {
    const region = this.regions.find(candidate => candidate.id === id);
    if (!region) throw new Error('Region is unavailable from the sample catalogue.');
    return JSON.parse(JSON.stringify(region));
  }
}
