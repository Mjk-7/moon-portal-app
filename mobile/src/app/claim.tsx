import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, Chip, Field, Notice, QueryState, Screen, SectionTitle } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { messageOf } from '@/lib/api';
import { useCompany } from '@/lib/company';
import { addDays, fromKey, todayKey } from '@/lib/dates';
import {
  type ClaimBill,
  type MyClaim,
  saveUpi,
  sendClaim,
  takeBackClaim,
  uploadClaimBill,
  useMyPay,
} from '@/lib/pay';

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const shortDay = (key: string) =>
  fromKey(key).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** How many of their claims show under the form. */
const RECENT = 8;

/*
 * Claim a reimbursement: a photo of the bill (a claim can't go without it),
 * what it was for and how much. The same claim as "Claim a reimbursement" on
 * the website's Home; the company's owners approve it under Payments and it
 * is paid on a Monday.
 */
export default function ClaimScreen() {
  const theme = useTheme();
  const pay = useMyPay();
  const { company: current } = useCompany();
  const companies = pay.data?.companies ?? [];
  const [companyId, setCompanyId] = useState<string | null>(null);
  // The company they were hired through pays them, so it comes first.
  const picked =
    companies.find((c) => c.companyId === companyId) ??
    companies.find((c) => c.hiring) ??
    companies.find((c) => c.companyId === current?.id) ??
    companies[0] ??
    null;

  const [photo, setPhoto] = useState<{ uri: string; type: string } | null>(null);
  // A bill is stored under the company it was added for.
  const [stored, setStored] = useState<{ companyId: string; bill: ClaimBill } | null>(null);
  const bill = stored && stored.companyId === picked?.companyId ? stored.bill : null;
  const [uploading, setUploading] = useState(false);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [spentOn, setSpentOn] = useState(todayKey());
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  if (pay.isLoading || pay.error)
    return (
      <Screen edgeTop={false}>
        <QueryState
          loading={pay.isLoading}
          error={pay.error}
          onRetry={() => void pay.refetch()}
          what="your payments"
        />
      </Screen>
    );
  if (!picked)
    return (
      <Screen edgeTop={false}>
        <Notice
          title="No company to claim from"
          body="Reimbursements are claimed from a company you work in or were hired through."
        />
      </Screen>
    );

  const add = async (uri: string, type: string, to: string) => {
    const name = `bill-${todayKey()}.${type === 'image/png' ? 'png' : 'jpg'}`;
    setPhoto({ uri, type });
    setStored(null);
    setUploading(true);
    try {
      setStored({ companyId: to, bill: await uploadClaimBill(to, { uri, name, type }) });
    } catch (e) {
      setPhoto(null);
      Alert.alert('Couldn’t add the photo', messageOf(e));
    } finally {
      setUploading(false);
    }
  };

  const take = (camera: boolean) => async () => {
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6 };
    if (camera) {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Camera access is off', 'Allow Portal to use the camera in Settings.');
        return;
      }
    }
    const res = camera
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
    const asset = res.canceled ? null : res.assets[0];
    if (!asset) return;
    const type = asset.mimeType && asset.mimeType !== 'image/heic' ? asset.mimeType : 'image/jpeg';
    await add(asset.uri, type, picked.companyId);
  };

  const ready = !!bill && !!title.trim() && Number(amount) > 0 && isDay(spentOn) && !uploading;

  const send = async () => {
    if (!ready || !bill) return;
    setSending(true);
    try {
      await sendClaim({
        companyId: picked.companyId,
        title: title.trim(),
        amount: Number(amount),
        spentOn,
        note: note.trim(),
        bill,
      });
      setPhoto(null);
      setStored(null);
      setTitle('');
      setAmount('');
      setNote('');
      setSpentOn(todayKey());
      Alert.alert(
        'Claim sent',
        `${picked.companyName}’s owners will look at it. Once approved it is paid on the next Monday.`,
      );
    } catch (e) {
      Alert.alert('Couldn’t send it', messageOf(e));
    } finally {
      setSending(false);
    }
  };

  const claims = (pay.data?.claims ?? []).filter((c) => c.kind === 'REIMBURSEMENT').slice(0, RECENT);
  const many = companies.length > 1;

  return (
    <Screen edgeTop={false}>
      {!pay.data?.bank?.upi ? <UpiCard /> : null}

      {many ? (
        <View style={styles.chips}>
          {companies.map((c) => (
            <Chip
              key={c.companyId}
              label={c.companyName}
              selected={c.companyId === picked.companyId}
              onPress={() => {
                setCompanyId(c.companyId);
                // The bill goes with the company: add the same photo again there.
                if (photo && c.companyId !== picked.companyId) void add(photo.uri, photo.type, c.companyId);
              }}
            />
          ))}
        </View>
      ) : null}

      <Card style={styles.photoCard}>
        {photo ? (
          <View>
            <Image source={{ uri: photo.uri }} style={styles.photo} contentFit="cover" />
            {uploading ? (
              <View style={[styles.overlay, { backgroundColor: theme.background + 'cc' }]}>
                <ActivityIndicator color={theme.text} />
                <ThemedText type="smallBold">Adding the photo…</ThemedText>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.empty}>
            <Icon name="receipt" size={34} color={theme.textSecondary} />
            <ThemedText themeColor="textSecondary" style={styles.center}>
              Take a photo of the bill. A claim can’t be sent without it.
            </ThemedText>
          </View>
        )}
        <View style={styles.buttons}>
          <Button
            title={photo ? 'Retake' : 'Take a photo'}
            icon={<Icon name="camera2" size={16} color={theme.onAccent} />}
            onPress={take(true)}
            disabled={uploading}
            style={styles.flex}
          />
          <Button title="Choose" kind="secondary" onPress={take(false)} disabled={uploading} style={styles.flex} />
        </View>
      </Card>

      <SectionTitle title="What it was for" />
      <Field value={title} onChangeText={setTitle} placeholder="e.g. Train to Bengaluru for the shoot" maxLength={160} />
      <View style={styles.row}>
        <Field
          value={amount}
          onChangeText={(t) => setAmount(t.replace(/[^\d.]/g, ''))}
          placeholder="Amount in ₹"
          keyboardType="decimal-pad"
          style={styles.flex}
        />
        <Field
          value={spentOn}
          onChangeText={setSpentOn}
          placeholder="YYYY-MM-DD"
          maxLength={10}
          style={styles.flex}
        />
      </View>
      <View style={[styles.chips, styles.days]}>
        <Chip label="Today" selected={spentOn === todayKey()} onPress={() => setSpentOn(todayKey())} />
        <Chip
          label="Yesterday"
          selected={spentOn === addDays(todayKey(), -1)}
          onPress={() => setSpentOn(addDays(todayKey(), -1))}
        />
      </View>
      <Field
        value={note}
        onChangeText={setNote}
        placeholder="A note for the owner (optional)"
        maxLength={1000}
        multiline
      />

      <Button
        title={Number(amount) > 0 ? `Claim ${rupees(Number(amount))}` : 'Send the claim'}
        busy={sending}
        disabled={!ready}
        onPress={send}
        style={styles.send}
      />

      {claims.length ? (
        <>
          <SectionTitle title="Your claims" />
          <Card style={styles.list}>
            {claims.map((c, i) => (
              <ClaimLine key={c.id} claim={c} today={pay.data?.today ?? todayKey()} company={many} first={i === 0} />
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

/** Asked for while they have no UPI ID: a claim is paid to it. */
function UpiCard() {
  const theme = useTheme();
  const [upi, setUpi] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await saveUpi(upi.trim());
    } catch (e) {
      Alert.alert('Couldn’t save it', messageOf(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card style={[styles.upi, { borderColor: theme.danger }]}>
      <ThemedText type="smallBold">Add your UPI ID to get paid</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        We have none for you yet. Payments and approved claims are sent to it.
      </ThemedText>
      <View style={styles.upiRow}>
        <Field
          value={upi}
          onChangeText={setUpi}
          placeholder="name@bank"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          maxLength={80}
          style={styles.flex}
        />
        <Button title="Save" small busy={saving} disabled={!upi.trim()} onPress={save} />
      </View>
    </Card>
  );
}

/** Where a claim stands, in the words of the website. */
function statusOf(c: MyClaim, today: string, theme: ReturnType<typeof useTheme>) {
  if (c.status === 'PENDING') return { text: 'Waiting', color: theme.textSecondary };
  if (c.status === 'DECLINED') return { text: 'Declined', color: theme.danger };
  if (c.status === 'WITHDRAWN') return { text: 'Taken back', color: theme.textSecondary };
  if (c.payment?.status === 'PAID')
    return { text: c.payment.paidOn ? `Paid ${shortDay(c.payment.paidOn)}` : 'Paid', color: theme.success };
  if (c.payment?.status === 'SKIPPED') return { text: 'Approved, not paid', color: theme.textSecondary };
  return {
    text: `To pay ${c.payment ? shortDay(c.payment.dueOn) : 'Monday'}`,
    color: c.payment && c.payment.dueOn < today ? theme.danger : theme.text,
  };
}

function ClaimLine({
  claim: c,
  today,
  company,
  first,
}: {
  claim: MyClaim;
  today: string;
  company: boolean;
  first: boolean;
}) {
  const theme = useTheme();
  const [busy, setBusy] = useState(false);
  const status = statusOf(c, today, theme);
  const approved = c.approvedAmount !== null && c.approvedAmount !== c.amount ? c.approvedAmount : null;
  const facts = [company ? c.companyName : null, c.spentOn ? shortDay(c.spentOn) : null].filter(Boolean);

  const takeBack = () =>
    Alert.alert('Take this claim back?', `${c.title}, ${rupees(c.amount)}`, [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Take it back',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await takeBackClaim(c.id);
          } catch (e) {
            Alert.alert('Couldn’t take it back', messageOf(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  return (
    <View
      style={[styles.line, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
      <View style={styles.lineTop}>
        <ThemedText type="smallBold" numberOfLines={2} style={styles.flex}>
          {c.title}
        </ThemedText>
        <ThemedText type="smallBold">{rupees(approved ?? c.amount)}</ThemedText>
      </View>
      <View style={styles.lineTop}>
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1} style={styles.flex}>
          {facts.join(' · ')}
        </ThemedText>
        <ThemedText type="small" style={{ color: status.color }}>
          {status.text}
        </ThemedText>
      </View>
      {approved !== null ? (
        <ThemedText type="small" themeColor="textSecondary">
          Asked for {rupees(c.amount)}
        </ThemedText>
      ) : null}
      {c.status === 'DECLINED' && c.declineReason ? (
        <ThemedText type="small" themeColor="textSecondary">
          {c.declineReason}
        </ThemedText>
      ) : null}
      {c.status === 'PENDING' ? (
        <Button title="Take it back" kind="secondary" small busy={busy} onPress={takeBack} style={styles.back} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, marginBottom: Spacing.two },
  days: { marginTop: Spacing.two },
  photoCard: { gap: Spacing.three, marginBottom: Spacing.three },
  photo: { width: '100%', aspectRatio: 3 / 4, borderRadius: 12 },
  overlay: {
    ...StyleSheet.absoluteFill,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
  },
  empty: { alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.four },
  buttons: { flexDirection: 'row', gap: Spacing.two },
  row: { flexDirection: 'row', gap: Spacing.two, marginTop: Spacing.two },
  send: { marginTop: Spacing.four, marginBottom: Spacing.four },
  upi: { gap: Spacing.one, marginBottom: Spacing.three },
  upiRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginTop: Spacing.two },
  list: { paddingVertical: 0 },
  line: { paddingVertical: Spacing.three, gap: 2 },
  lineTop: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.two },
  back: { alignSelf: 'flex-start', marginTop: Spacing.two },
});
