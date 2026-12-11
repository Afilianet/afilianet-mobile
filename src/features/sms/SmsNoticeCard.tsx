import { StyleSheet, Text, View } from "react-native";
import { PublicPrivacyLinks } from "../../components/privacy/PublicPrivacyLinks";
import { Button } from "../../components/ui/Button";
import { colors, spacing, typography } from "../../components/ui/theme";
import { strings } from "../../i18n";
import type { SmsNoticeState } from "./useSmsNotice";

/**
 * The SMS notice, on the same screen and before the button that sends the
 * code. Informative only: there is nothing to accept. When no notice can be
 * shown, it says so and offers a retry; the screen then refuses to send.
 */
export function SmsNoticeCard({ state }: { state: SmsNoticeState }) {
  if (!state.notice) {
    return (
      <View style={styles.box} testID="sms-notice-unavailable">
        <Text accessibilityRole="alert" style={styles.body}>{strings.access.smsNotice.unavailable}</Text>
        <Button label={strings.access.smsNotice.retry} variant="ghost" onPress={state.retry} />
      </View>
    );
  }
  return (
    <View style={styles.box} testID="sms-notice">
      <Text style={styles.body} testID="sms-notice-text">{state.notice.text}</Text>
      <PublicPrivacyLinks privacy deletion={false} privacyLabel={strings.access.smsNotice.privacyLink} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing.xs },
  body: { ...typography.caption, color: colors.textSecondary },
});
