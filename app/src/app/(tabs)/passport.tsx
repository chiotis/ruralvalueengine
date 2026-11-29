import { useCallback } from "react";
import { SectionList, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { useI18n } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import { useApi } from "../../lib/useApi";
import { Button, Card, H2, P, State, Stat } from "../../components/ui";
import { colors, inter, radius, shadow, space } from "../../lib/theme";
import { kindOfId } from "../../lib/points";
import { plainText } from "../../lib/html";

interface Entry {
  kind: "checkin" | "route";
  target_id: string;
  event_id: string;
  occurred_at: string;
}

/** Engine ids: member and POI QR targets use the catalogue id; packages and routes use theirs. */
const detailPath = (e: Entry) => (e.kind === "route" && e.target_id.startsWith("pkg-") ? `/package/${e.target_id}` : `/item/${e.target_id}`);

export default function Passport() {
  const { t, lang } = useI18n();
  const session = useSession();
  const router = useRouter();
  const res = useApi<{ entries: Entry[] }>(session.visitor ? "/v1/me/passport" : null, "visitor");
  const names = useApi<{ items: { id: string; title: string }[] }>(`/v1/catalog/businesses?lang=${lang}&limit=200`);
  const pois = useApi<{ items: { id: string; title: string }[] }>(`/v1/catalog/pois?lang=${lang}&limit=200`);
  const routes = useApi<{ items: { id: string; title: string }[] }>(`/v1/catalog/routes?lang=${lang}&limit=200`);
  useFocusEffect(
    useCallback(() => {
      if (session.visitor) void res.reload();
    }, [session.visitor, res.reload]),
  );

  if (!session.visitor) {
    return (
      <View style={{ padding: space.lg }}>
        <Card>
          <H2>{t.passport}</H2>
          <P muted>{t.loginHelp}</P>
          <Button title={t.verify} onPress={() => router.push("/login")} />
        </Card>
      </View>
    );
  }

  const title = new Map([...(names.data?.items ?? []), ...(pois.data?.items ?? []), ...(routes.data?.items ?? [])].map((i) => [i.id, i.title]));
  const entries = res.data?.entries ?? [];
  const el = lang === "el";
  const checkins = entries.filter((e) => e.kind === "checkin");
  const bizEntries = checkins.filter((e) => kindOfId(e.target_id) === "business");
  const poiEntries = checkins.filter((e) => kindOfId(e.target_id) !== "business");
  const routeEntries = entries.filter((e) => e.kind === "route");
  const distinct = (l: Entry[]) => new Set(l.map((e) => e.target_id)).size;
  const fmt = new Intl.DateTimeFormat(el ? "el-GR" : "en-GB", { day: "numeric", month: "short", year: "numeric" });

  const sections = [
    { key: "business", title: el ? "Επιχειρήσεις" : "Businesses", data: bizEntries },
    { key: "poi", title: el ? "Σημεία ενδιαφέροντος" : "Points of interest", data: poiEntries },
    { key: "route", title: el ? "Διαδρομές" : "Routes", data: routeEntries },
  ].filter((x) => x.data.length);

  const ICON = { business: "storefront", poi: "location", route: "trail-sign" } as const;

  return (
    <SectionList
      contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: 96 }}
      sections={sections}
      keyExtractor={(e) => e.event_id}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View style={{ gap: space.md }}>
          <View style={styles.bizCard}>
            <View style={styles.bizIcon}>
              <Ionicons name="storefront" size={30} color={colors.ink} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.bizValue}>{distinct(bizEntries)}</Text>
              <Text style={styles.bizLabel}>{el ? "Επιχειρήσεις που στηρίξατε" : "Businesses you've supported"}</Text>
              <Text style={styles.bizSub}>{`${bizEntries.length} ${el ? (bizEntries.length === 1 ? "επίσκεψη" : "επισκέψεις") : bizEntries.length === 1 ? "visit" : "visits"}`}</Text>
            </View>
            <Ionicons name="ribbon" size={40} color="rgba(255,255,255,0.25)" />
          </View>
          <View style={{ flexDirection: "row", gap: space.md }}>
            <Stat icon="trail-sign" label={el ? "Διαδρομές" : "Routes"} value={routeEntries.length} />
            <Stat icon="location" label={el ? "Σημεία" : "Places"} value={distinct(poiEntries)} />
          </View>
          <State loading={res.loading && !res.data} error={res.error} onRetry={res.reload} empty={!res.loading && entries.length === 0 && t.noPassport} />
        </View>
      }
      renderSectionHeader={({ section }) => <Text style={styles.section}>{`${section.title} · ${section.data.length}`}</Text>}
      renderItem={({ item, section }) => {
        const k = section.key as keyof typeof ICON;
        const biz = k === "business";
        return (
          <Card onPress={() => router.push(detailPath(item))} style={{ ...styles.row, ...(biz ? styles.bizRow : null) }}>
            <View style={[styles.dot, biz && { backgroundColor: colors.green }]}>
              <Ionicons name={ICON[k]} size={18} color={biz ? "#fff" : colors.greenOnSoft} />
            </View>
            <View style={{ flex: 1 }}>
              <P style={{ fontWeight: "700" }} numberOfLines={2}>
                {plainText(title.get(item.target_id) ?? item.target_id)}
              </P>
              <P muted style={{ fontSize: 13 }}>
                {fmt.format(new Date(item.occurred_at))}
              </P>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </Card>
        );
      }}
      onRefresh={res.reload}
      refreshing={false}
    />
  );
}

const styles = StyleSheet.create({
  bizCard: { flexDirection: "row", alignItems: "center", gap: space.lg, backgroundColor: colors.green, borderRadius: radius.lg, padding: space.lg, overflow: "hidden", ...shadow },
  bizIcon: { width: 60, height: 60, borderRadius: 30, backgroundColor: colors.sky, alignItems: "center", justifyContent: "center" },
  bizValue: { fontFamily: inter, fontSize: 40, lineHeight: 48, fontWeight: "800", color: "#fff" },
  bizLabel: { fontFamily: inter, fontSize: 15, lineHeight: 20, fontWeight: "700", color: "#fff" },
  bizSub: { fontFamily: inter, fontSize: 13, lineHeight: 18, color: "rgba(255,255,255,0.8)" },
  section: { fontFamily: inter, fontSize: 12, lineHeight: 16, fontWeight: "800", letterSpacing: 0.8, textTransform: "uppercase", color: colors.brown, marginTop: space.md, marginBottom: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, marginBottom: space.sm },
  bizRow: { borderWidth: 1.5, borderColor: colors.green },
  dot: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.greenSoft, alignItems: "center", justifyContent: "center" },
});
