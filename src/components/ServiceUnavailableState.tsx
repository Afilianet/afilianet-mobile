import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { config } from "../config/env";
import { Icon } from "../design-system/icons/Icon";
import { apiOrigin } from "../features/surveys/origin";
import { displayState, pendingForAccount } from "../features/surveys/outbox";
import { strings } from "../i18n";
import { countAssistedAwaitingSync } from "../services/assistedQueue";
import type { User } from "../types/api";
import { Button } from "./ui/Button";
import { colors, spacing, typography } from "./ui/theme";

/** A survey response that still has something for the server: answers or audio. Blocked or rejected ones do not wait. */
const WAITING = new Set(["saved", "pending_sync", "audio_pending"]);

/**
 * Records of THIS account and THIS API server that really wait to sync: assisted
 * drafts not refused for good, and survey responses whose answers or audio are
 * still to be sent. Read locally; nothing is sent.
 */
export async function countPendingForUser(userId: string): Promise<number> {
  const current = apiOrigin(config.apiBaseUrl);
  const [assisted, surveys] = await Promise.all([
    countAssistedAwaitingSync(userId).catch(() => 0),
    pendingForAccount(userId).catch(() => []),
  ]);
  const responses = surveys.reduce(
    (total, scope) => total + scope.items.filter((item) => (item as { origin?: string }).origin === current && WAITING.has(displayState(item))).length,
    0,
  );
  return assisted + responses;
}

/**
 * Auth status "serviceUnavailable": /me answered a temporary 503 while the
 * session was being restored. The session is kept; nothing is sent with it.
 * With this token's saved profile it says whose session it is and, when there
 * are any, how many of that account's records wait to sync; without one, only
 * that the session is saved (nothing is made up). The only action asks /me again; it
 * never runs in a loop and never claims anything was sent.
 */
export function ServiceUnavailableState({
  user,
  onRetry,
  countPending = countPendingForUser,
}: {
  user: User | null;
  onRetry: () => Promise<void>;
  countPending?: (userId: string) => Promise<number>;
}) {
  const [retrying, setRetrying] = useState(false);
  const [pending, setPending] = useState<number | null>(null);
  const copy = strings.app.serviceUnavailable;
  useEffect(() => {
    if (!user) return;
    let active = true;
    countPending(user.id).then((value) => { if (active) setPending(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [user, countPending]);
  return (
    <View style={styles.container} testID="service-unavailable">
      <Icon name="alerta" size={28} color={colors.warning} />
      <Text style={styles.title} accessibilityRole="header">{copy.title}</Text>
      <Text style={styles.message}>{user ? copy.account(user.first_name) : copy.noProfile}</Text>
      {/* Only this account's records, and only when there are some: zero (or no saved profile) says nothing. */}
      {user && pending !== null && pending > 0 ? (
        <Text style={styles.message} testID="service-unavailable-pending">{copy.pending(pending)}</Text>
      ) : null}
      <Button
        label={copy.retry}
        loading={retrying}
        disabled={retrying}
        onPress={() => {
          setRetrying(true);
          void onRetry().finally(() => setRetrying(false));
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", alignItems: "center", gap: spacing.md, padding: spacing.xl, backgroundColor: colors.background },
  title: { ...typography.subtitle, color: colors.textPrimary, textAlign: "center" },
  message: { ...typography.body, color: colors.textSecondary, textAlign: "center" },
});
