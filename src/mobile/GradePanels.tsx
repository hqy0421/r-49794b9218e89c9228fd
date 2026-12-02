import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Network } from '../graph/network';
import type { Region } from '../pack/catalog';
import type { Profile } from '../rules/passability';
import { assessGrade, GRADE_STATUS_LABELS, formatGrade, type GradeStatus, type GradeVerdict } from '../rules/grade';
import type { Route } from '../journey/route';

const STATUS_COLORS: Record<GradeStatus, { bg: string; fg: string; border: string }> = {
  confirmed: { bg: '#e2f0e6', fg: '#14532d', border: '#9fc7ae' },
  uncertain: { bg: '#f8ecd0', fg: '#7c4d05', border: '#e0c07a' },
  blocked: { bg: '#f7e3dc', fg: '#863a29', border: '#d9a797' },
};

export function GradeBadge({ status }: { status: GradeStatus }) {
  const colors = STATUS_COLORS[status];
  return (
    <View accessibilityRole="text" accessibilityLabel={GRADE_STATUS_LABELS[status]}
      style={[styles.badge, { backgroundColor: colors.bg, borderColor: colors.border }]}>
      <Text style={[styles.badgeText, { color: colors.fg }]}>{GRADE_STATUS_LABELS[status]}</Text>
    </View>
  );
}

export function GradeEvidence({ verdict }: { verdict: GradeVerdict }) {
  const color = verdict.status === 'uncertain' ? '#7c4d05' : verdict.status === 'blocked' ? '#863a29' : '#456054';
  return <Text style={[styles.evidence, { color }]}>{verdict.evidence}</Text>;
}

function PanelButton({ label, onPress, primary, disabled, danger }: {
  label: string; onPress: () => void; primary?: boolean; disabled?: boolean; danger?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }}
      onPress={onPress} disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        primary && styles.buttonPrimary,
        danger && styles.buttonDanger,
        disabled && styles.buttonDisabled,
        pressed && styles.buttonPressed,
      ]}>
      <Text style={[styles.buttonText, primary && styles.buttonTextLight, danger && styles.buttonDangerText]}>{label}</Text>
    </Pressable>
  );
}

function directionLabel(arc: Route['legs'][number]['arc']): string {
  return arc.direction === 'forward' ? 'Forward (mapped direction)' : 'Reverse';
}

/**
 * Separate risk review for the case where no fully confirmed route exists.
 * Shows every uncertain segment's measurement interval, the limit it crosses
 * and the survey basis; adoption is an explicit user action.
 */
export function UncertainRiskCard({ route, region, busy, onAdopt, onDecline }: {
  route: Route;
  region: Region;
  busy?: boolean;
  onAdopt: () => void;
  onDecline: () => void;
}) {
  return (
    <View style={styles.riskCard} accessibilityLiveRegion="polite">
      <View style={styles.riskHeader}>
        <Text accessibilityRole="header" style={styles.riskTitle}>Uncertain route · your decision</Text>
        <GradeBadge status="uncertain" />
      </View>
      <Text style={styles.riskBody}>
        No route is fully confirmed for the selected profile. The shortest candidate is{' '}
        {Math.round(route.metres)} m with {route.risks.length} segment
        {route.risks.length === 1 ? '' : 's'} whose measured grade interval crosses a limit.
        TrailKind keeps confirmed routes first and will not start this route until you adopt it.
      </Text>
      {route.risks.map(({ arc, assessment }) => {
        const toward = region.places.find(place => place.id === arc.to)?.name ?? arc.to;
        return (
          <View key={arc.edge.id + '/' + arc.direction} style={styles.riskLeg}>
            <View style={styles.riskLegHead}>
              <Text style={styles.label}>{arc.edge.name} · {directionLabel(arc)}</Text>
              <GradeBadge status={assessment.status} />
            </View>
            <Text style={styles.muted}>Toward {toward}</Text>
            <GradeEvidence verdict={assessment} />
            <Text style={styles.muted}>
              Measured {formatGrade(assessment.measured)}% · interval {formatGrade(assessment.low)}–
              {formatGrade(assessment.high)}% · limits uphill {formatGrade(assessment.allowedHigh)}% /
              downhill {formatGrade(-assessment.allowedLow)}% · survey {arc.edge.surveyedOn} · {arc.edge.surface}
            </Text>
          </View>
        );
      })}
      <Text style={styles.riskNote}>
        Risk: the true grade may be steeper than the profile allows. The interval is the survey
        measurement plus its reported error; crossing a threshold means the reading alone cannot
        confirm passability.
      </Text>
      <View style={styles.riskActions}>
        <PanelButton label="Adopt this route" primary disabled={busy} onPress={onAdopt} />
        <PanelButton label="Do not use" danger disabled={busy} onPress={onDecline} />
      </View>
    </View>
  );
}

/**
 * Full per-arc grade confidence list for the selected profile. Each segment is
 * evaluated once per permitted direction, so reverse verdicts use the negated
 * grade and the corresponding uphill/downhill limits.
 */
export function GradeOverview({ network, profile }: { network: Network; profile: Profile }) {
  const rows: Array<{ key: string; name: string; direction: string; toward: string; verdict: GradeVerdict }> = [];
  for (const edge of network.segments.values()) {
    for (const arc of network.arcs(edge)) {
      rows.push({
        key: edge.id + '/' + arc.direction,
        name: edge.name,
        direction: arc.direction === 'forward' ? 'Forward' : 'Reverse',
        toward: network.places.get(arc.to)?.name ?? arc.to,
        verdict: assessGrade(arc, profile),
      });
    }
  }
  return (
    <View style={styles.stack}>
      <Text style={styles.body}>
        Rule: the whole measurement interval must lie inside the profile limits for a segment to be
        confirmed passable. An interval crossing a limit is uncertain; one wholly beyond is blocked.
        Reverse arcs are re-checked with the reversed grade and the uphill/downhill limits.
      </Text>
      {rows.map(row => (
        <View key={row.key} style={styles.overviewRow}>
          <View style={styles.overviewMain}>
            <Text style={styles.label}>{row.name} · {row.direction} → {row.toward}</Text>
            <Text style={styles.muted}>
              Interval {formatGrade(row.verdict.low)}–{formatGrade(row.verdict.high)}% ·
              allowed {formatGrade(row.verdict.allowedLow)} to {formatGrade(row.verdict.allowedHigh)}%
            </Text>
          </View>
          <GradeBadge status={row.verdict.status} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
  body: { fontSize: 14, lineHeight: 20, color: '#253c32' },
  label: { fontSize: 15, fontWeight: '700', color: '#172e25' },
  muted: { color: '#456054', fontSize: 13, lineHeight: 18 },
  evidence: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  badge: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 3, alignSelf: 'flex-start' },
  badgeText: { fontSize: 12, fontWeight: '800', letterSpacing: 0.2 },
  overviewRow: { flexDirection: 'row', alignItems: 'center', gap: 10,
    borderTopWidth: 1, borderColor: '#dbe4d9', paddingTop: 8 },
  overviewMain: { flex: 1, gap: 2 },
  riskCard: { borderWidth: 1.5, borderColor: '#d9b36a', backgroundColor: '#fdf6e7',
    borderRadius: 14, padding: 13, gap: 9 },
  riskHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  riskTitle: { flex: 1, fontSize: 17, fontWeight: '800', color: '#6b4408' },
  riskBody: { fontSize: 14, lineHeight: 20, color: '#4d3a12' },
  riskLeg: { borderTopWidth: 1, borderColor: '#e6d3a8', paddingTop: 9, gap: 3 },
  riskLegHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  riskNote: { fontSize: 12.5, lineHeight: 18, color: '#6b5320', fontStyle: 'italic' },
  riskActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 44, justifyContent: 'center', borderRadius: 10, backgroundColor: '#eaf0e5',
    borderColor: '#d7e3d4', borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
  buttonPrimary: { backgroundColor: '#9a6a0f', borderColor: '#9a6a0f' },
  buttonDanger: { backgroundColor: '#f7e3dc', borderColor: '#d9a797' },
  buttonDisabled: { opacity: 0.48 },
  buttonPressed: { opacity: 0.75 },
  buttonText: { fontSize: 14, fontWeight: '700', color: '#193d30' },
  buttonTextLight: { color: '#fff' },
  buttonDangerText: { color: '#863a29' },
});
