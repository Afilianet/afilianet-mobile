import { useRouter } from "expo-router";
import { releaseFeatures } from "../../config/release";
import { useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { isApiError } from "../../api/errors";
import { useAuth } from "../../auth/AuthContext";
import { strings } from "../../i18n";
import { OrganizationReloadButton } from "../../components/OrganizationReloadButton";
import { ActiveOrganizationBar } from "../../components/ActiveOrganizationBar";
import { NotificationBell } from "../../components/NotificationBell";
import { Card } from "../../components/ui/Card";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { colors, measures, spacing, typography } from "../../components/ui/theme";
import { SectionCard } from "../../components/SectionCard";
import { PrivacyNoticeBanner } from "../../components/privacy/PrivacyNoticeBanner";
import { ForeignPendingNotice } from "../../components/ForeignPendingNotice";
import { Icon } from "../../design-system/icons/Icon";
import { useAffiliateProfile } from "../../hooks/useAffiliateProfile";
import { useCompliance } from "../../hooks/useCompliance";
import { useCommissions } from "../../hooks/useCommissions";
import { useWallet } from "../../hooks/useWallet";
import { useSponsoredAffiliates } from "../../hooks/useSponsoredAffiliates";
import { useUnreadNotificationCount } from "../../hooks/useUnreadNotificationCount";
import { routes } from "../../navigation/routes";
import { analytics } from "../../services/analytics";
import { useOrganization } from "../../state/OrganizationContext";
import { affiliateProfilePresence, identityCaptureAvailable, isOrganizationStaff, ownerSelfEnrollment } from "../../state/membership";
import { affiliateStatusCopy, complianceStatusCopy, commissionStatusCopy } from "../../design-system/statusMapping";
import { formatDate } from "../../utils/date";
import { formatMoney } from "../../utils/money";
import { canShareReferral } from "../../utils/referral";
import { surveysPreviewEnabled } from "../../features/surveys/flags";
import { HomeSurveysCard } from "../../components/surveys/HomeSurveysCard";
import { recaptureRequest } from "../../components/compliance/recaptureRequest";
import type { AffiliateProfile, AffiliateRef, Commission, ComplianceCase, WalletSummary } from "../../types/api";

export default function HomeScreen() {
  const { activeOrganization } = useOrganization();

  const affiliateQuery = useAffiliateProfile();
  const complianceQuery = useCompliance();
  const commissionsQuery = useCommissions(releaseFeatures.commerce);
  const walletQuery = useWallet(releaseFeatures.commerce);
  const sponsoredQuery = useSponsoredAffiliates(affiliateQuery.data?.id);
  // Same query key as NotificationBell's own call, so this shares its cache
  // entry rather than firing a second request -- this instance exists only
  // so pull-to-refresh can include the unread badge in its refetch batch.
  const unreadCountQuery = useUnreadNotificationCount();

  const [refreshing, setRefreshing] = useState(false);
  const walletViewedRef = useRef(false);

  useEffect(() => {
    analytics.capture("home_viewed");
  }, []);

  useEffect(() => {
    if (releaseFeatures.commerce && walletQuery.isSuccess && !walletViewedRef.current) {
      walletViewedRef.current = true;
      analytics.capture("wallet_section_viewed");
    }
  }, [walletQuery.isSuccess]);

  // API #75: an explicit "no profile here" (never a missing field) hides every personal card.
  const profileAbsent = affiliateProfilePresence(activeOrganization) === "absent";

  async function handleRefresh() {
    setRefreshing(true);
    try {
      // refetch() ignores `enabled`: personal data is never re-requested for an account without a profile.
      if (profileAbsent) {
        await unreadCountQuery.refetch();
        return;
      }
      await Promise.all([
        affiliateQuery.refetch(),
        complianceQuery.refetch(),
        ...(releaseFeatures.commerce ? [commissionsQuery.refetch(), walletQuery.refetch()] : []),
        sponsoredQuery.refetch(),
        unreadCountQuery.refetch(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }

  const noAffiliateProfile = isApiError(affiliateQuery.error) && affiliateQuery.error.kind === "not_found";

  return (
    <ScrollView
      testID="home-scroll"
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} />}
    >
      <Header />
      <PrivacyNoticeBanner />
      <ForeignPendingNotice />
      {surveysPreviewEnabled ? <HomeSurveysCard /> : null}

      {profileAbsent ? (
        <StaffWithoutProfileCard staff={isOrganizationStaff(activeOrganization)} selfEnrollment={ownerSelfEnrollment(activeOrganization)} />
      ) : (
        <>
      {noAffiliateProfile ? (
        <EnrollmentBanner />
      ) : (
        <SectionCard
          title={strings.home.affiliateStatusTitle}
          query={affiliateQuery}
          isEmpty={() => false}
          enabled={Boolean(activeOrganization)}
          disabledTitle={strings.noOrganization.description}
        >
          {(affiliate) => <AffiliateStatusContent affiliate={affiliate} />}
        </SectionCard>
      )}

      <ComplianceCard query={complianceQuery} enabled={Boolean(activeOrganization)} />

      {releaseFeatures.commerce ? (
        <SectionCard
          title={strings.home.commissionsTitle}
          query={commissionsQuery}
          isEmpty={(list) => list.length === 0}
          emptyTitle={strings.home.noCommissionsYet}
          enabled={Boolean(activeOrganization)}
          disabledTitle={strings.noOrganization.description}
        >
          {(list) => <CommissionsContent commissions={list} />}
        </SectionCard>
      ) : null}

      {releaseFeatures.commerce ? (
        <SectionCard
          title={strings.home.walletTitle}
          query={walletQuery}
          isEmpty={(list) => list.length === 0}
          emptyTitle={strings.home.noWalletBalanceYet}
          enabled={Boolean(activeOrganization)}
          disabledTitle={strings.noOrganization.description}
        >
          {(list) => <WalletContent wallets={list} />}
        </SectionCard>
      ) : null}

      {activeOrganization && affiliateQuery.isSuccess ? (
        <NetworkPreviewCard sponsor={affiliateQuery.data.sponsor} query={sponsoredQuery} />
      ) : null}
        </>
      )}
    </ScrollView>
  );
}

/**
 * Instead of the personal cards, for an account with no affiliate profile in
 * this organization: what it is, and -- for staff -- where its work is.
 * Never «No iniciada» nor «Iniciar verificación».
 */
function StaffWithoutProfileCard({ staff, selfEnrollment }: { staff: boolean; selfEnrollment: { available: boolean; suggested: boolean } }) {
  const router = useRouter();
  return (
    <Card style={styles.enrollmentCard} testID="home-staff-without-profile">
      <Text style={styles.enrollmentTitle}>{strings.staffWithoutProfile.title}</Text>
      <Text style={styles.meta}>{staff ? strings.staffWithoutProfile.staffDescription : strings.staffWithoutProfile.description}</Text>
      {/* API #158: only the active owner, only when the server offers it; highlighted when creation suggested it. */}
      {selfEnrollment.available ? (
        <>
          {selfEnrollment.suggested ? <Text style={styles.meta}>{strings.ownerEnrollment.cardSuggested}</Text> : null}
          <Button
            label={strings.ownerEnrollment.cardAction}
            variant={selfEnrollment.suggested ? "primary" : "secondary"}
            size="sm"
            testID="owner-enrollment-start"
            onPress={() => router.push(routes.ownerEnrollment as never)}
          />
        </>
      ) : null}
      {staff ? (
        <Button label={strings.organizationAffiliates.open} variant="secondary" size="sm" onPress={() => router.push(routes.network as never)} />
      ) : null}
      {/* A profile created later shows up here without signing out. */}
      <OrganizationReloadButton variant="ghost" />
    </Card>
  );
}

function Header() {
  const { user } = useAuth();

  return (
    <View style={styles.header}>
      <View style={styles.headerTopRow}>
        <Text style={styles.greeting}>{user ? strings.home.greeting(user.first_name) : strings.home.welcome}</Text>
        <NotificationBell />
      </View>
      <ActiveOrganizationBar />
    </View>
  );
}

/** Its own card, apart from the organization bar: two different actions, never mistaken for each other. */

function EnrollmentBanner() {
  return (
    <Card style={styles.enrollmentCard}>
      <Text style={styles.enrollmentTitle}>{strings.joinAffiliateProgram.title}</Text>
      <Text style={styles.meta}>{strings.home.enrollment.description}</Text>
    </Card>
  );
}

function AffiliateStatusContent({ affiliate }: { affiliate: AffiliateProfile }) {
  const router = useRouter();
  const status = affiliateStatusCopy(affiliate.status);
  return (
    <View style={styles.stateGroupLocal}>
      <View style={styles.row}>
        <Badge label={status.label} tone={status.tone} />
        <Text style={styles.code}>{affiliate.affiliate_code}</Text>
      </View>
      {affiliate.joined_at ? <Text style={styles.meta}>{strings.home.joinedOn(formatDate(affiliate.joined_at))}</Text> : null}
      <Text style={styles.meta}>
        {affiliate.activated_at ? strings.home.activatedOn(formatDate(affiliate.activated_at)) : strings.home.notYetActivated}
      </Text>
      {canShareReferral(affiliate.status) ? (
        <Button
          label={strings.home.shareReferralLink}
          variant="secondary"
          size="sm"
          iconLeft={<Icon name="compartir" size={14} color={colors.textPrimary} />}
          onPress={() => router.push(routes.referral as never)}
        />
      ) : null}
    </View>
  );
}

function ComplianceCard({ query, enabled }: { query: ReturnType<typeof useCompliance>; enabled: boolean }) {
  const router = useRouter();
  const notStarted = complianceStatusCopy("not_started");
  // API #86: the status stays readable; no way into capture is offered.
  const captureAvailable = identityCaptureAvailable(useOrganization().activeOrganization);
  const unavailable = <Text testID="home-kyc-capture-unavailable" style={styles.meta}>{strings.compliance.captureUnavailable.title}</Text>;

  function goToCompliance() {
    analytics.capture("compliance_cta_pressed");
    router.push(routes.compliance as never);
  }

  return (
    <SectionCard
      title={strings.compliance.screenTitle}
      query={query}
      enabled={enabled}
      disabledTitle={strings.noOrganization.description}
      emptyContent={
        <View style={styles.stateGroupLocal}>
          <Badge label={notStarted.label} tone={notStarted.tone} />
          {notStarted.description ? <Text style={styles.meta}>{notStarted.description}</Text> : null}
          {captureAvailable ? <Button label={strings.compliance.startVerification} variant="secondary" onPress={goToCompliance} /> : unavailable}
        </View>
      }
    >
      {(compliance: ComplianceCase) => {
        const status = complianceStatusCopy(compliance.status);
        return (
          <View style={styles.stateGroupLocal}>
            <Badge label={status.label} tone={status.tone} />
            {status.description ? <Text style={styles.meta}>{status.description}</Text> : null}
            {captureAvailable && compliance.steps && recaptureRequest(compliance.current_step, compliance.steps) ? (
              <View testID="home-recapture-request" style={styles.stateGroupLocal} accessible accessibilityRole="alert">
                <Badge label={strings.compliance.recaptureRequest.badge} tone="warning" />
                <Text style={styles.meta}>{strings.home.livenessRecaptureRequested}</Text>
              </View>
            ) : null}
            {compliance.status === "approved" ? null : captureAvailable ? (
              <Button label={strings.home.continueVerification} variant="secondary" onPress={goToCompliance} />
            ) : unavailable}
          </View>
        );
      }}
    </SectionCard>
  );
}

function CommissionsContent({ commissions }: { commissions: Commission[] }) {
  const router = useRouter();
  const recent = [...commissions]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 5);

  return (
    <View style={styles.stateGroupLocal}>
      {recent.map((commission) => {
        const status = commissionStatusCopy(commission.status);
        return (
          <View key={commission.id} style={styles.commissionRow}>
            <View style={styles.commissionMeta}>
              <Text style={styles.meta}>{formatDate(commission.created_at)}</Text>
              <Badge label={status.label} tone={status.tone} />
            </View>
            <Text style={styles.amount}>{formatMoney(commission.amount, commission.currency)}</Text>
          </View>
        );
      })}
      <Button
        label={strings.home.viewAllCommissions}
        variant="ghost"
        size="sm"
        onPress={() => router.push(routes.commissions as never)}
      />
    </View>
  );
}

function WalletContent({ wallets }: { wallets: WalletSummary[] }) {
  const router = useRouter();
  return (
    <View style={styles.stateGroupLocal}>
      {wallets.map((wallet) => (
        <View key={wallet.currency} style={styles.walletBlock}>
          <Text style={styles.walletCurrency}>{wallet.currency}</Text>
          <Text style={styles.meta}>{strings.home.pendingAmount(formatMoney(wallet.pending_balance, wallet.currency))}</Text>
          <Text style={styles.amount}>{strings.home.availableAmount(formatMoney(wallet.available_balance, wallet.currency))}</Text>
        </View>
      ))}
      <Button label={strings.home.viewWallet} variant="ghost" size="sm" onPress={() => router.push(routes.wallet as never)} />
    </View>
  );
}

function NetworkPreviewCard({
  sponsor,
  query,
}: {
  sponsor: AffiliateRef | null | undefined;
  query: ReturnType<typeof useSponsoredAffiliates>;
}) {
  const router = useRouter();
  return (
    <SectionCard
      title={strings.home.networkTitle}
      query={query}
      isEmpty={(page) => page.data.length === 0 && !sponsor}
      emptyTitle={strings.home.noNetworkActivityYet}
    >
      {(page) => {
        const total = page.meta?.total ?? page.data.length;
        const isExact = page.meta?.total !== undefined || page.data.length < 5;
        return (
          <View style={styles.stateGroupLocal}>
            <Text style={styles.meta}>{sponsor ? strings.home.sponsoredBy(sponsor.affiliate_code) : strings.home.noSponsor}</Text>
            <Text style={styles.meta}>{strings.home.directReferrals(total, isExact)}</Text>
            <Button label={strings.home.viewNetwork} variant="ghost" size="sm" onPress={() => router.push(routes.network as never)} />
          </View>
        );
      }}
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: measures.mobileGutter,
    gap: spacing.md,
  },
  header: {
    gap: spacing.md,
  },
  headerTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  greeting: {
    ...typography.title,
    color: colors.textPrimary,
  },
  enrollmentCard: {
    gap: spacing.xs,
  },
  enrollmentTitle: {
    ...typography.subtitle,
    color: colors.textPrimary,
  },
  stateGroupLocal: {
    gap: spacing.sm,
    alignItems: "flex-start",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  code: {
    ...typography.body,
    color: colors.textSecondary,
  },
  meta: {
    ...typography.body,
    color: colors.textSecondary,
  },
  amount: {
    ...typography.subtitle,
    color: colors.textPrimary,
  },
  commissionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
    gap: spacing.sm,
  },
  commissionMeta: {
    gap: spacing.xs,
  },
  walletBlock: {
    gap: 2,
  },
  walletCurrency: {
    ...typography.caption,
    fontWeight: "700",
    color: colors.textSecondary,
  },
});
