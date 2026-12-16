import { JetBrainsMono_400Regular, JetBrainsMono_500Medium, JetBrainsMono_700Bold } from "@expo-google-fonts/jetbrains-mono";
import { Manrope_400Regular, Manrope_500Medium, Manrope_600SemiBold, Manrope_700Bold, Manrope_800ExtraBold } from "@expo-google-fonts/manrope";
import { QueryClientProvider } from "@tanstack/react-query";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { useFonts } from "expo-font";
import { useRouter, useSegments } from "expo-router";
import { RootStack } from "../navigation/RootStack";
import { resetTo } from "../navigation/rootNavigation";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { queryClient } from "../api/queryClient";
import { strings } from "../i18n";
import { AuthProvider } from "../auth/AuthProvider";
import { pendingReferralPath, usePendingReferral } from "../auth/pendingReferral";
import { useAuth } from "../auth/AuthContext";
import { PushLifecycle } from "../components/PushLifecycle";
import { AppErrorBoundary } from "../components/AppErrorBoundary";
import { EnvironmentRibbon } from "../components/EnvironmentRibbon";
import { ErrorState } from "../components/ErrorState";
import { OriginUnverifiedState } from "../components/OriginUnverifiedState";
import { ServiceUnavailableState } from "../components/ServiceUnavailableState";
import { LoadingState } from "../components/LoadingState";
import { isExemptRoute, resolveRedirect } from "../navigation/rootNavigationGuard";
import { initSentry } from "../services/sentry";
import { sweepOrphanRecordings } from "../features/surveys/orphanRecordings";
import { OrganizationProvider } from "../state/OrganizationProvider";
import { reviewBlocks, syncPrivacyReview, usePrivacyReview } from "../state/privacyReview";
import { fetchMyPrivacy, myPrivacyKey } from "../api/privacy";
import { useApiQuery } from "../hooks/useApiQuery";
import { useOrganization } from "../state/OrganizationContext";

initSentry();

// Before any screen can start a recording: unencrypted interview audio left by a
// recording the system killed is removed (see orphanRecordings.ts).
sweepOrphanRecordings();

// Held until the official Manrope/JetBrains Mono weights are loaded, so the
// app never flashes system-font text -- see src/design-system/README.md.
void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
    JetBrainsMono_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      void SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <AppErrorBoundary>
      {/* Light-first baseline: dark status bar icons/text so they stay
          visible against the app's light background (see
          design-system/theme.ts). Flip to "light" alongside that file if
          the app ever switches back to a dark default. */}
      <StatusBar style="dark" />
      {/* Android is edge-to-edge: the window no longer resizes for the keyboard
          (Expo SDK 57 keyboard guide). Screens with fields use
          KeyboardAwareScrollView from this provider. */}
      <KeyboardProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <OrganizationProvider>
              <PushLifecycle />
              <RootNavigation />
              <EnvironmentRibbon />
            </OrganizationProvider>
          </AuthProvider>
        </QueryClientProvider>
      </KeyboardProvider>
    </AppErrorBoundary>
  );
}

/**
 * API #93: whether the server blocks this account until it reviews a notice,
 * read once per session from GET /me/privacy (exempt from the block); every
 * 409 privacy_notice_review_required also raises it (api/client.ts). An API
 * without the route (404) leaves everything as before.
 */
function usePrivacyReviewSync(signedIn: boolean, userId: string | undefined) {
  const query = useApiQuery(myPrivacyKey(userId), fetchMyPrivacy, { enabled: signedIn && Boolean(userId) });
  useEffect(() => {
    if (signedIn && query.data !== undefined) syncPrivacyReview(query.data);
  }, [signedIn, query.data]);
}

function RootNavigation() {
  const { status: authStatus, onboardingRoute, user, retrySession } = useAuth();
  usePrivacyReviewSync(authStatus === "signedIn", user?.id);
  const privacyReview = usePrivacyReview();
  const pendingReferral = usePendingReferral();
  const pendingPath = pendingReferral ? pendingReferralPath(pendingReferral) : null;
  const { status: orgStatus, organizations, activeOrganization, error: orgError, refresh: refreshOrganizations } = useOrganization();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    const target = resolveRedirect({
      authStatus,
      orgStatus,
      hasActiveOrganization: Boolean(activeOrganization),
      organizationsCount: organizations.length,
      segments,
      pendingReferralPath: pendingPath,
      onboardingRoute,
      privacyReviewBlocking: authStatus === "signedIn" && reviewBlocks(privacyReview, activeOrganization?.id),
    });
    if (target) {
      resetTo(router, target);
    }
  }, [authStatus, orgStatus, activeOrganization, organizations.length, segments, router, pendingPath, onboardingRoute, privacyReview]);

  if (authStatus === "loading") {
    return <LoadingState message={strings.app.startingUp} />;
  }

  if (authStatus === "originUnverified") {
    return <OriginUnverifiedState onRetry={retrySession} />;
  }

  if (authStatus === "serviceUnavailable") {
    return <ServiceUnavailableState user={user} onRetry={retrySession} />;
  }

  // Without this, a failed organization load leaves every tenant-scoped
  // query disabled (they all gate on activeOrganization) with no way to
  // recover -- every screen would sit in permanent, silent loading. This is
  // the one place that state is visible regardless of which screen is active.
  if (authStatus === "signedIn" && orgStatus === "error" && !isExemptRoute(segments)) {
    return <ErrorState error={orgError} onRetry={() => void refreshOrganizations()} />;
  }

  return <RootStack />;
}
