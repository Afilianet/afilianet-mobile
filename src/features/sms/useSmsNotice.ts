import { useCallback, useEffect, useRef, useState } from "react";
import { chooseSmsNotice, readCachedSmsNotice, refreshSmsNotice, type SmsNotice } from "./smsNotice";

export interface SmsNoticeState {
  /** What the screen shows; null only if no notice at all can be shown (then no SMS may be sent). */
  notice: SmsNotice | null;
  /** Tries the server again (the "Reintentar" of the blocked state). */
  retry: () => void;
}

/**
 * Shows the shipped notice at once (registration never waits for the
 * endpoint), then the cached server notice, then the server's current one.
 */
export function useSmsNotice(): SmsNoticeState {
  const [notice, setNotice] = useState<SmsNotice | null>(() => chooseSmsNotice(null, null));
  const mounted = useRef(true);

  const load = useCallback(async () => {
    const cached = await readCachedSmsNotice();
    if (mounted.current && cached) setNotice((current) => chooseSmsNotice(null, cached, current));
    const fresh = await refreshSmsNotice();
    if (mounted.current && fresh) setNotice(fresh);
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  return { notice, retry: () => void load() };
}
