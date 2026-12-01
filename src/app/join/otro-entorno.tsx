import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../components/ui/Button";
import { colors, spacing, typography } from "../../components/ui/theme";
import { Logo } from "../../design-system/icons/Logo";
import { strings } from "../../i18n";
import { routes } from "../../navigation/routes";

/**
 * A referral link of another Afilianet environment (staging in the public app,
 * or production in the test app). Nothing is looked up, saved or accepted.
 */
export default function OtherEnvironmentLinkScreen() {
  const router = useRouter();
  const copy = strings.auth.join.otherEnvironment;
  return (
    <View style={styles.container} testID="join-other-environment">
      <Logo variant="violeta" height={32} />
      <Text style={styles.title} accessibilityRole="header">{copy.title}</Text>
      <Text style={styles.message}>{copy.message}</Text>
      <Button label={copy.home} onPress={() => router.replace(routes.home as never)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", alignItems: "center", gap: spacing.md, padding: spacing.xl, backgroundColor: colors.background },
  title: { ...typography.subtitle, color: colors.textPrimary, textAlign: "center" },
  message: { ...typography.body, color: colors.textSecondary, textAlign: "center" },
});
