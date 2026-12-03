import type { Href, useRouter } from 'expo-router';

/**
 * Back, or somewhere sensible when there is nothing to go back to: a page
 * reloaded in the browser, or a screen opened from a link, has no history, and
 * a bare `router.back()` there does nothing. Home sends a signed-out or
 * unfinished user on to the right place by itself.
 */
export function goBack(router: ReturnType<typeof useRouter>, fallback: Href = '/') {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}
