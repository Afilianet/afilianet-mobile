import { routeForIncomingLink } from "../utils/referralLinks";

/**
 * Every URL that opens the app passes through here, with the app closed
 * (initial: true) or already open (initial: false); Expo Router hands over the
 * full URL. HTTPS App Links (https://admin.afilianet.mx/join/{organization}/{code}
 * on com.afilianet.mobile) become the usual join screen, which never accepts an
 * invitation by itself; a link of another Afilianet environment goes to a
 * refusal screen. Everything else is left as it was. Must never throw.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    return routeForIncomingLink(path, initial);
  } catch {
    return initial ? "/" : null;
  }
}
