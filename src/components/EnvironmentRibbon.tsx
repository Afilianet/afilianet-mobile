import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { config, type AppEnvironment } from "../config/env";
import { colors, radius, spacing, typography } from "../design-system/theme";
import { strings } from "../i18n";

/**
 * Adopted (Andrés, 2026-12-01): a test build must never be mistaken for the public
 * app. On every screen, a small «PRUEBAS» tag over the top corner; it never
 * takes touches or space. Production and development builds show nothing.
 */
export function EnvironmentRibbon({ appEnv = config.appEnv }: { appEnv?: AppEnvironment }) {
  const insets = useSafeAreaInsets();
  if (appEnv !== "staging" && appEnv !== "internal") return null;
  return (
    <View
      pointerEvents="none"
      accessible
      accessibilityLabel={strings.app.testBuild.accessibilityLabel}
      testID="environment-ribbon"
      style={[styles.ribbon, { top: insets.top + spacing.xs }]}
    >
      <Text style={styles.text}>{strings.app.testBuild.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  ribbon: {
    position: "absolute",
    right: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.semantic.warning.base,
    zIndex: 1000,
    elevation: 1000,
  },
  text: { ...typography.label, color: colors.textPrimary },
});
