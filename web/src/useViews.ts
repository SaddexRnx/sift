import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from './api.ts';

/**
 * Tells the server a page was opened. The server has already seen the document
 * request; this covers everything the router renders afterwards, so a reader
 * who moves from the landing page to a posting and then to settings shows up
 * on all three instead of once.
 *
 * Nothing about the person travels with it: a path, and the browser clock so
 * a visit lands in the hour it happened rather than the hour the request
 * arrived. The response only says whether it was counted.
 */
export function useTrackViews(enabled: boolean) {
  const location = useLocation();

  useEffect(() => {
    if (!enabled) return;
    // A reader who asked not to be measured is not measured.
    if (navigator.doNotTrack === '1' || (navigator as any).globalPrivacyControl === true) return;
    if (document.visibilityState === 'prerender') return;
    const now = new Date();
    // The chart is by UTC hour, and the server checks the claim against UTC.
 const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
    const timer = setTimeout(() => {
      // A page left within a second was a bounce through a redirect, not a read.
      void api('/api/views', { method: 'POST', body: { path: location.pathname, minute } }).catch(() => {});
    }, 1000);
    return () => clearTimeout(timer);
  }, [enabled, location.pathname]);
}
