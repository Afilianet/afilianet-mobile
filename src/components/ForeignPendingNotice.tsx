import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, radius, spacing, typography } from "../design-system/theme";
import { strings } from "../i18n";
import { countForeignPending, foreignPendingTotal, NO_FOREIGN_PENDING, type ForeignPending } from "../services/foreignPending";

/**
 * Records this phone keeps for another API server (a staging beta updated to
 * the production app): how many and of which kind, nothing about anyone. No
 * button: nothing here moves, sends or deletes them (recovery is a supervised
 * procedure, see the release document). Renders nothing when there are none.
 */
export function ForeignPendingNotice({ load = countForeignPending }: { load?: () => Promise<ForeignPending> }) {
  const [counts, setCounts] = useState<ForeignPending>(NO_FOREIGN_PENDING);
  useEffect(() => {
    let active = true;
    load().then((value) => { if (active) setCounts(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [load]);
  if (foreignPendingTotal(counts) === 0) return null;
  const copy = strings.app.foreignPending;
  const parts = [
    counts.assisted ? copy.assisted(counts.assisted) : null,
    counts.surveyResponses ? copy.surveyResponses(counts.surveyResponses) : null,
    counts.surveyDrafts ? copy.surveyDrafts(counts.surveyDrafts) : null,
  ].filter((part): part is string => part !== null);
  return (
    <View style={styles.box} testID="foreign-pending-notice" accessibilityRole="summary">
      <Text style={styles.title}>{copy.title}</Text>
      <Text style={styles.body}>{copy.body(copy.join(parts))}</Text>
      <Text style={styles.body}>{copy.recovery}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.semantic.warning.base,
    backgroundColor: colors.semantic.warning.soft,
  },
  title: { ...typography.bodyStrong, color: colors.textPrimary },
  body: { ...typography.body, color: colors.textPrimary },
});
