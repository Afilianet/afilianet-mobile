import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Icon } from "../design-system/icons/Icon";
import { strings } from "../i18n";
import { Button } from "./ui/Button";
import { colors, spacing, typography } from "./ui/theme";

/**
 * The stored session's API server could not be confirmed (auth status
 * "originUnverified"). Nothing of that session is used; pending records stay
 * on the phone. The only way out is checking again.
 */
export function OriginUnverifiedState({ onRetry }: { onRetry: () => Promise<void> }) {
  const [retrying, setRetrying] = useState(false);
  const copy = strings.app.originUnverified;
  return (
    <View style={styles.container} testID="origin-unverified">
      <Icon name="alerta" size={28} color={colors.warning} />
      <Text style={styles.title} accessibilityRole="header">{copy.title}</Text>
      <Text style={styles.message}>{copy.message}</Text>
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
