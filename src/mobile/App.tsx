import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { RegionSource, type Region } from '../pack/catalog';
import { InstalledRegions, toNetwork } from '../pack/installed';
import { FieldLog, forRegion, type Observation } from '../field/observations';
import { active, profiles } from '../rules/passability';
import { begin, relocate, previewJourney, resumeJourney, type Guidance } from '../journey/session';
import type { Route, RouteResult } from '../journey/route';
import { RegionMap } from './RegionMap';
import { GradeBadge, GradeEvidence, GradeOverview, UncertainRiskCard } from './GradePanels';

const source = new RegionSource();
const installed = new InstalledRegions(AsyncStorage);
const field = new FieldLog(AsyncStorage);
const minute = 60_000;
const demoStart = Date.UTC(2025, 5, 16, 10);

function Action({ label, onPress, selected, disabled, primary }: {
  label: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }}
      onPress={onPress} disabled={disabled}
      style={({ pressed }) => [styles.action, (selected || primary) && styles.chosen,
        disabled && styles.disabled, pressed && styles.pressed]}>
      <Text style={[styles.actionText, (selected || primary) && styles.chosenText]}>{label}</Text>
    </Pressable>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return <View style={styles.card}><Text accessibilityRole="header" style={styles.heading}>{title}</Text>{children}</View>;
}

function RouteDetails({ result, region }: { result: RouteResult; region: Region }) {
  if (result.kind === 'unavailable') {
    const message = {
      location: 'Position unavailable. Use a usable location sample to resume.',
      'blocked-position': 'Stopped at the current segment. No allowed way off this segment is confirmed.',
      disconnected: 'No route meets the selected conditions.',
    }[result.cause];
    return <View style={styles.stack}>
      <Text accessibilityLiveRegion="polite" style={styles.warning}>{message}</Text>
      {result.blocked.map(({ arc, reasons, grade }) => (
        <View key={arc.edge.id + '/' + arc.direction} style={styles.leg}>
          <Text style={styles.body}>
            {arc.edge.name} toward {region.places.find(place => place.id === arc.to)?.name ?? arc.to}
            {' · '}{reasons.map(reason => reason.message).join(' ')}
          </Text>
          {grade && <GradeEvidence verdict={grade} />}
        </View>
      ))}
    </View>;
  }
  return <View style={styles.stack}>
    <Text accessibilityLiveRegion="polite" style={styles.summary}>
      {result.legs.length ? Math.round(result.metres) + ' m remaining' : 'At the destination'}
    </Text>
    {result.confidence === 'uncertain' ? (
      <View style={styles.uncertainBanner}>
        <GradeBadge status="uncertain" />
        <Text style={styles.uncertainBannerText}>
          This route contains {result.risks.length} grade segment
          {result.risks.length === 1 ? '' : 's'} whose measurement interval crosses a limit.
          Review the evidence below; the route was adopted explicitly.
        </Text>
      </View>
    ) : (
      <Text style={styles.confirmedNote}>
        Confirmed route · every grade measurement interval stays within the selected limits.
      </Text>
    )}
    {result.legs.map(({ arc, metres, fromFraction, grade }, i) => (
      <View key={arc.edge.id + '/' + i} style={styles.leg}>
        <View style={styles.legHead}>
          <Text style={styles.label}>{arc.edge.name} · {Math.round(metres)} m</Text>
          <GradeBadge status={grade.status} />
        </View>
        <Text style={styles.body}>
          {fromFraction > 0 && fromFraction < 1 ? 'From current position toward ' : 'Toward '}
          {region.places.find(place => place.id === arc.to)?.name ?? arc.to}
          {' · measured grade '}{arc.slope}% · {arc.edge.surface}
        </Text>
        <GradeEvidence verdict={grade} />
        <Text style={styles.muted}>
          {arc.edge.crossing === 'none' ? 'Path' : arc.edge.crossing === 'signal' ? 'Signal crossing' : 'Marked crossing'}
          {' · survey '}{arc.edge.surveyedOn}
        </Text>
      </View>
    ))}
  </View>;
}

export default function App() {
  const [regions, setRegions] = useState<Region[]>([]);
  const [records, setRecords] = useState<Observation[]>([]);
  const [regionId, setRegionId] = useState('');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(true);
  const [storageReady, setStorageReady] = useState(false);
  const [notice, setNotice] = useState('');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [profileId, setProfileId] = useState(profiles[0]!.id);
  const [guidance, setGuidance] = useState<Guidance | null>(null);
  const [at, setAt] = useState(demoStart);
  const [edgeId, setEdgeId] = useState('');
  const [note, setNote] = useState('');
  const [windowMinutes, setWindowMinutes] = useState(30);
  const [uncertainChoice, setUncertainChoice] = useState<'pending' | 'adopted' | 'declined'>('pending');
  const writeInProgress = useRef(false);

  const region = regions.find(item => item.id === regionId);
  const network = region && toNetwork(region);
  const profile = profiles.find(item => item.id === profileId) ?? profiles[0]!;
  const destinations = region?.places.filter(place => place.destination) ?? [];
  const observations = region ? forRegion(records, region) : [];
  const activeIds = new Set(observations.filter(row => active(row, at)).map(row => row.edgeId));
  const journey = region && network ? (
    guidance ? resumeJourney(region, network, guidance, profile, records, at) :
      origin && destination ? previewJourney(region, network, origin, destination, profile, records, at) : undefined
  ) : undefined;
  const confirmedRoute: Route | null = journey?.kind === 'journey' ? journey.confirmed : null;
  const uncertainRoute: Route | null = journey?.kind === 'journey' ? journey.uncertain : null;
  const unavailableResult: RouteResult | null = journey?.kind === 'unavailable' ? journey : null;
  // Route whose details and Start action are active for the current screen.
  const detailsRoute: Route | null = guidance
    ? (confirmedRoute ?? uncertainRoute)
    : confirmedRoute ?? (uncertainChoice === 'adopted' ? uncertainRoute : null);
  // The map previews the uncertain candidate in amber until the user declines.
  const mapRoute: Route | undefined = guidance
    ? (confirmedRoute ?? uncertainRoute ?? undefined)
    : confirmedRoute ?? (uncertainChoice === 'declined' ? undefined : uncertainRoute ?? undefined);

  function chooseOrigin(next: string) { setOrigin(next); setUncertainChoice('pending'); }
  function chooseDestination(next: string) { setDestination(next); setUncertainChoice('pending'); }
  function chooseProfile(next: string) { setProfileId(next); setUncertainChoice('pending'); }

  function selectRegion(next?: Region) {
    const places = next?.places.filter(place => place.destination) ?? [];
    setRegionId(next?.id ?? '');
    setOrigin(places[0]?.id ?? '');
    setDestination(places[1]?.id ?? '');
    setEdgeId(next?.segments[0]?.id ?? '');
    setNote('');
    setGuidance(null);
    setUncertainChoice('pending');
  }

  useEffect(() => {
    let live = true;
    Promise.all([installed.read(), field.read()]).then(([storedRegions, storedRecords]) => {
      if (!live) return;
      setRegions(storedRegions);
      setRecords(storedRecords);
      selectRegion(storedRegions[0]);
      setStorageReady(true);
    }).catch(error => {
      if (live) setNotice(String(error.message ?? error));
    }).finally(() => {
      if (live) setBusy(false);
    });
    return () => { live = false; };
  }, []);

  async function write(operation: () => Promise<void>) {
    if (writeInProgress.current || !storageReady) return;
    writeInProgress.current = true;
    setBusy(true);
    setNotice('');
    try {
      await operation();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Device storage is unavailable.');
    } finally {
      setBusy(false);
      writeInProgress.current = false;
    }
  }

  function download(id: string) {
    if (offline) return;
    void write(async () => {
      const next = await installed.download(source, id);
      setRegions(next);
      if (!regionId) selectRegion(next.find(item => item.id === id));
      setNotice('Region saved to this device.');
    });
  }

  function remove(id: string) {
    if (guidance?.regionId === id) return;
    void write(async () => {
      const next = await installed.remove(id);
      setRegions(next);
      if (id === regionId) selectRegion(next[0]);
      setNotice('Region removed from this device.');
    });
  }

  function addObservation() {
    if (!region) return;
    void write(async () => {
      const next = await field.add(region, { edgeId, note, startsAt: at, endsAt: at + windowMinutes * minute });
      setRecords(next);
      setNote('');
      setNotice('Closure saved on this device.');
    });
  }

  function withdraw(id: string) {
    void write(async () => {
      setRecords(await field.withdraw(id));
      setNotice('Closure withdrawn.');
    });
  }

  const position = guidance?.position;
  const positionName = position?.kind === 'place' ? network?.places.get(position.placeId)?.name :
    position?.kind === 'segment' ? network?.segments.get(position.edgeId)?.name +
      ' · ' + Math.round(position.fraction * 100) + '% from mapped start' : 'Unconfirmed location';

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.brand}>TrailKind</Text>
          <Text style={styles.subtitle}>Offline accessible walks</Text>
          <Text style={styles.headerStatus}>{offline ? 'Offline mode' : 'Sample catalogue available'}</Text>
        </View>
        <View style={styles.content}>
          <Card title="Offline areas">
            <Text style={styles.body}>The sample catalogue uses synthetic maps. Saved areas and closures stay on this device.</Text>
            <Action label={offline ? 'Reconnect catalogue' : 'Work offline'} selected={offline} onPress={() => setOffline(!offline)} />
            {source.list().map(entry => {
              const local = regions.find(item => item.id === entry.id);
              return <View style={styles.region} key={entry.id}>
                <View style={styles.stack}>
                  <Text style={styles.label}>{entry.name}</Text>
                  <Text style={styles.muted}>{local ? 'Saved · revision ' + local.revision : 'Not downloaded'}</Text>
                </View>
                <View style={styles.row}>
                  {local ? <>
                    <Action label={regionId === local.id ? 'Area selected' : 'Open area'}
                      selected={regionId === local.id} disabled={busy || guidance !== null}
                      onPress={() => selectRegion(local)} />
                    <Action label="Remove area" disabled={busy || guidance?.regionId === local.id}
                      onPress={() => remove(local.id)} />
                    {entry.revision > local.revision && <Action label="Update area" disabled={offline || busy || guidance !== null}
                      onPress={() => download(entry.id)} />}
                  </> : <Action label="Download area" primary disabled={offline || busy || !storageReady}
                    onPress={() => download(entry.id)} />}
                </View>
              </View>;
            })}
          </Card>
          {(busy || notice) && <Text accessibilityLiveRegion="polite" style={styles.body}>
            {busy ? 'Reading or saving device data…' : notice}
          </Text>}
          {region && network && <>
            <Card title={region.name + ' map'}>
              <RegionMap network={network} route={mapRoute}
                position={position} blocked={activeIds} />
              <View style={styles.row}>
                <Text style={styles.muted}>Green = confirmed grade · amber dashed = uncertain grade · blue location · dashed red = closure/break</Text>
                <Text style={styles.muted}>{new Date(at).toISOString().slice(11, 16)} UTC sample time</Text>
              </View>
              <Action label="Advance sample clock by 15 minutes" disabled={busy} onPress={() => setAt(at + 15 * minute)} />
            </Card>
            <Card title={guidance ? 'Active walk' : 'Plan a walk'}>
              {guidance ? <View style={styles.stack}>
                <Text style={styles.label}>{'To ' + (network.places.get(guidance.destination)?.name ?? guidance.destination)}</Text>
                <Text accessibilityLiveRegion="polite" style={styles.body}>{positionName}</Text>
              </View> : <>
                <Text style={styles.label}>From</Text>
                <View style={styles.row}>{destinations.map(place =>
                  <Action key={place.id} label={place.name} selected={origin === place.id} disabled={busy}
                    onPress={() => chooseOrigin(place.id)} />)}</View>
                <Text style={styles.label}>To</Text>
                <View style={styles.row}>{destinations.map(place =>
                  <Action key={place.id} label={place.name} selected={destination === place.id} disabled={busy}
                    onPress={() => chooseDestination(place.id)} />)}</View>
              </>}
              <Text style={styles.label}>Access profile</Text>
              <View style={styles.row}>{profiles.map(item =>
                <Action key={item.id} label={item.label} selected={item.id === profileId} disabled={busy}
                  onPress={() => chooseProfile(item.id)} />)}</View>

              {unavailableResult && <RouteDetails result={unavailableResult} region={region} />}

              {guidance && detailsRoute && <RouteDetails result={detailsRoute} region={region} />}

              {!guidance && confirmedRoute && <RouteDetails result={confirmedRoute} region={region} />}

              {!guidance && !confirmedRoute && uncertainRoute && uncertainChoice === 'pending' && (
                <UncertainRiskCard route={uncertainRoute} region={region} busy={busy}
                  onAdopt={() => setUncertainChoice('adopted')}
                  onDecline={() => setUncertainChoice('declined')} />
              )}
              {!guidance && !confirmedRoute && uncertainRoute && uncertainChoice === 'adopted' && (
                <View style={styles.stack}>
                  <RouteDetails result={uncertainRoute} region={region} />
                  <Text style={styles.adoptedNote}>Uncertain route adopted — the grade risk is accepted for this walk.</Text>
                </View>
              )}
              {!guidance && !confirmedRoute && uncertainRoute && uncertainChoice === 'declined' && (
                <View style={styles.declinedBox}>
                  <Text accessibilityLiveRegion="polite" style={styles.declinedText}>
                    No route is fully confirmed for these settings. The uncertain route was not adopted.
                  </Text>
                  <Action label="Review uncertain route" disabled={busy} onPress={() => setUncertainChoice('pending')} />
                </View>
              )}

              {guidance ? <Action label="End walk" disabled={busy} onPress={() => {
                setGuidance(null);
                setUncertainChoice('pending');
              }} /> :
                detailsRoute && detailsRoute.legs.length > 0 &&
                <Action label={detailsRoute.confidence === 'uncertain' ? 'Start walk with uncertain grades' : 'Start walk'}
                  primary disabled={busy} onPress={() => setGuidance(begin(detailsRoute))} />}
            </Card>
            <Card title={'Grade confidence · ' + profile.label}>
              <GradeOverview network={network} profile={profile} />
            </Card>
            {guidance && <Card title="Location samples">
              <Text style={styles.body}>Select a junction or a measured point on a segment. Routing starts from the projected position.</Text>
              <View style={styles.row}>{region.places.map(place =>
                <Action key={place.id} label={place.name} disabled={busy}
                  onPress={() => setGuidance(relocate(network, guidance, { x: place.x, y: place.y, accuracy: 3 }))} />)}</View>
              <View style={styles.row}>
                {region.segments.map(edge => {
                  const a = network.places.get(edge.from);
                  const b = network.places.get(edge.to);
                  if (!a || !b) return null;
                  return <Action key={edge.id} label={'Midpoint · ' + edge.name} disabled={busy}
                    onPress={() => setGuidance(relocate(network, guidance,
                      { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, accuracy: 3 }))} />;
                })}
                <Action label="Location unavailable" disabled={busy}
                  onPress={() => setGuidance(relocate(network, guidance, { x: 0, y: 0, accuracy: 90 }))} />
              </View>
            </Card>}
            <Card title="Field closures">
              <Text style={styles.body}>Choose a local segment and record when it becomes impassable.</Text>
              <View style={styles.row}>{region.segments.map(edge =>
                <Action key={edge.id} label={edge.name} selected={edgeId === edge.id} disabled={busy}
                  onPress={() => setEdgeId(edge.id)} />)}</View>
              <TextInput accessibilityLabel="Closure reason" placeholder="Closure reason" placeholderTextColor="#596b62"
                style={styles.input} value={note} onChangeText={setNote} editable={!busy} maxLength={160} />
              <View style={styles.row}>{[15, 30, 60].map(duration =>
                <Action key={duration} label={duration + ' min'} selected={windowMinutes === duration} disabled={busy}
                  onPress={() => setWindowMinutes(duration)} />)}</View>
              <Action label="Record closure" primary disabled={busy || !note.trim() || !edgeId} onPress={addObservation} />
              {observations.map(row => (
                <View key={row.id} style={styles.leg}>
                  <Text style={styles.label}>{network.segments.get(row.edgeId)?.name ?? row.edgeId} · {row.note}</Text>
                  <Text style={styles.muted}>
                    {active(row, at) ? 'Active' : at < row.startsAt ? 'Scheduled' : 'Expired'} · through{' '}
                    {new Date(row.endsAt).toISOString().slice(11, 16)} UTC
                  </Text>
                  <Action label="Withdraw closure" disabled={busy} onPress={() => withdraw(row.id)} />
                </View>
              ))}
            </Card>
          </>}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f4f6ef' },
  page: { width: '100%', maxWidth: 660, alignSelf: 'center', paddingBottom: 36 },
  header: { backgroundColor: '#154838', padding: 24, paddingTop: 34, gap: 5 },
  brand: { fontSize: 34, fontWeight: '800', letterSpacing: -1, color: '#f5f9ea' },
  subtitle: { color: '#e2edde', fontSize: 16 },
  headerStatus: { marginTop: 10, fontSize: 14, fontWeight: '700', color: '#e0f2ae' },
  content: { padding: 14, gap: 12 },
  card: { backgroundColor: '#fff', borderColor: '#dbe4d9', borderWidth: 1,
    borderRadius: 16, padding: 15, gap: 10 },
  heading: { color: '#163b2e', fontWeight: '800', fontSize: 20 },
  body: { fontSize: 15, lineHeight: 21, color: '#253c32' },
  label: { fontSize: 15, fontWeight: '700', color: '#172e25' },
  muted: { color: '#456054', fontSize: 13, lineHeight: 18 },
  region: { borderTopWidth: 1, borderColor: '#dbe4d9', paddingTop: 10, gap: 7 },
  stack: { gap: 5 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start',
    borderRadius: 10, backgroundColor: '#eaf0e5', borderColor: '#d7e3d4',
    borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  chosen: { borderColor: '#1b5d47', backgroundColor: '#1b5d47' },
  actionText: { fontSize: 14, fontWeight: '600', color: '#193d30' },
  chosenText: { color: '#fff' },
  disabled: { opacity: 0.48 },
  pressed: { opacity: 0.75 },
  summary: { fontSize: 17, fontWeight: '800', color: '#165440' },
  warning: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: '#863a29' },
  leg: { borderTopWidth: 1, borderColor: '#dbe4d9', paddingVertical: 8, gap: 3 },
  legHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  confirmedNote: { fontSize: 13.5, lineHeight: 19, fontWeight: '700', color: '#1b5d47' },
  uncertainBanner: { flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#f8ecd0', borderColor: '#e0c07a', borderWidth: 1, borderRadius: 10, padding: 9 },
  uncertainBannerText: { flex: 1, fontSize: 13.5, lineHeight: 19, fontWeight: '700', color: '#7c4d05' },
  adoptedNote: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: '#7c4d05' },
  declinedBox: { gap: 8, borderWidth: 1, borderColor: '#dbe4d9', borderRadius: 12, padding: 12, backgroundColor: '#f4f6ef' },
  declinedText: { fontSize: 14, lineHeight: 20, color: '#253c32' },
  input: { padding: 10, borderColor: '#aebfb3', borderWidth: 1, borderRadius: 10,
    color: '#253c32', minHeight: 44, fontSize: 15 },
});
