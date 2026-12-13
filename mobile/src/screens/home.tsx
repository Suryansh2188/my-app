import React from 'react';
import { Pressable, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { api } from '../api';
import { useAuth } from '../auth';
import { menuFor } from '../menu';
import { Badge, Card, Empty, Line, Loaded, Screen, Title, colors, hhmm, money, s, useLoad } from '../ui';

const Stat = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <View style={[s.card, { flexGrow: 1, flexBasis: 150 }]}>
    <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text }}>{value}</Text>
    <Text style={s.muted}>{label}</Text>
  </View>
);

function Section({ title, items, render }: { title: string; items?: any[]; render: (x: any) => React.ReactNode }) {
  if (!items) return null;
  return <><Title>{title}</Title>{items.length ? items.map((x, i) => <React.Fragment key={x.id ?? i}>{render(x)}</React.Fragment>) : <Empty />}</>;
}

export function Home({ navigation, wide }: any) {
  const { user } = useAuth();
  const state = useLoad(() => api('/dashboard'));
  const go = (name: string, params?: any) => navigation.navigate(name, params);

  return (
    <Loaded state={state}>{(d: any) => (
      <Screen>
        <Text style={s.title}>Hello, {user.full_name}</Text>
        {!wide && (
          <View style={s.row}>
            {menuFor(user.role).map((m) => (
              <Pressable key={m.name} accessibilityRole="button" onPress={() => go(m.name)} style={[s.card, { width: '30.5%', flexGrow: 1, alignItems: 'center', marginBottom: 0 }]}>
                <Text style={{ fontSize: 22 }}>{m.icon}</Text>
                <Text style={{ fontSize: 12, textAlign: 'center', marginTop: 4 }}>{m.title}</Text>
              </Pressable>
            ))}
          </View>
        )}

        {d.stats && (
          <View style={s.row}>
            {d.stats.total_students !== undefined && <>
              <Stat label="Students" value={d.stats.total_students} />
              <Stat label="Active / inactive" value={`${d.stats.active_students} / ${d.stats.inactive_students}`} />
              <Stat label="Instructors" value={d.stats.instructors} />
              <Stat label="Classes today" value={d.stats.classes_today} />
              <Stat label="Attendance today" value={d.stats.attendance_today == null ? '–' : `${d.stats.attendance_today}%`} />
            </>}
            <Stat label="Collected this month" value={money(d.stats.collected_this_month)} />
            <Stat label="Pending fees" value={money(d.stats.pending_fees)} />
          </View>
        )}

        {d.children?.map((k: any) => (
          <View key={k.id}>
            <Card onPress={() => go('Student', { id: k.id })}>
              <View style={s.line}>
                <View style={{ flex: 1 }}>
                  <Text style={s.title}>{k.full_name}</Text>
                  <Text style={s.muted}>{k.code} · {k.batch_name ?? 'No batch'}</Text>
                  <Text style={s.muted}>Belt: {k.belt_name ?? '–'} · Attendance: {k.attendance.percent ?? '–'}{k.attendance.percent != null ? '%' : ''}</Text>
                  <Text style={[s.muted, k.fees.overdue > 0 && { color: colors.bad }]}>
                    {k.fees.due > 0 ? `Fees due: ${money(k.fees.due)} (next ${k.fees.next_due})` : 'No fees due'}
                  </Text>
                </View>
                <View accessibilityLabel="Attendance QR code"><QRCode value={k.qr_token} size={88} /></View>
              </View>
            </Card>
            <Section title="Upcoming classes" items={k.upcoming.slice(0, 3)} render={(c) => <Line title={`${c.day}  ${hhmm(c.start_time)}–${hhmm(c.end_time)}`} sub={c.batch_name} />} />
            {k.exams.length > 0 && <Section title="Examination schedule" items={k.exams} render={(e) => <Line title={e.name} sub={e.exam_date} />} />}
            {k.achievements.length > 0 && <Section title="Achievements" items={k.achievements} render={(a) => <Line title={`🏅 ${a.belt_name}`} sub={`Promoted ${a.promoted_on}`} />} />}
          </View>
        ))}
        {d.children?.length === 0 && <Empty text="No student is linked to this account." />}

        <Section title="Today's classes" items={d.today} render={(c) => (
          <Line title={`${hhmm(c.start_time)}  ${c.batch_name}`} right={<Badge value={c.status} />} sub="Tap to mark attendance" onPress={() => go('Attendance', { id: c.id })} />
        )} />
        <Section title="My batches" items={d.batches} render={(b) => <Line title={b.name} sub={`${b.students} students`} onPress={() => go('Students', { batch_id: b.id })} />} />
        <Section title="Recently absent" items={d.absent} render={(a) => <Line title={a.full_name} sub={`${a.day} · ${a.batch_name}`} onPress={() => go('Student', { id: a.id })} />} />
        <Section title="Upcoming examinations" items={d.exams} render={(e) => <Line title={e.name} sub={e.exam_date} />} />
        <Section title="Recent admissions" items={d.admissions} render={(a) => <Line title={a.full_name} sub={`${a.code} · ${a.joining_date}`} onPress={() => go('Student', { id: a.id })} />} />
        <Section title="Recent payments" items={d.payments} render={(p) => <Line title={p.full_name} sub={p.received_on} right={<Text style={s.bold}>{money(p.amount)}</Text>} />} />
        <Section title="Latest announcements" items={d.notices} render={(n) => <Line title={n.title} sub={String(n.publish_at).slice(0, 10)} onPress={() => go('Notices')} />} />
      </Screen>
    )}</Loaded>
  );
}
