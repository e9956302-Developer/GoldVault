'use client';
import { useEffect } from 'react';

/**
 * Animated vault-wheel browser-tab icon (owner, 16 Dec 2026).
 * While any wait is on screen (VaultWheel / aria-busy — page load,
 * login, save/post, search, print prep) the tab icon becomes the
 * simplified thick-line animated wheel; when idle the original static
 * brand icon returns. Title text is never touched. Safari does not
 * animate SVG favicons, so it simply shows the wheel's static frame
 * while busy and the brand icon when idle. Reduced-motion users keep
 * the static icon at all times.
 */
const ANIMATED = '/brand/vault-wheel-animated.svg';

export default function FaviconWheel() {
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let busy = false;
    let restoreTimer: ReturnType<typeof setTimeout> | null = null;

    const iconLinks = () =>
      Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]'));

    const setBusy = (next: boolean) => {
      if (next === busy) return;
      busy = next;
      for (const link of iconLinks()) {
        if (next) {
          if (!link.dataset.gvOriginalHref) {
            link.dataset.gvOriginalHref = link.getAttribute('href') ?? '';
            link.dataset.gvOriginalType = link.getAttribute('type') ?? '';
          }
          link.setAttribute('href', ANIMATED);
          link.setAttribute('type', 'image/svg+xml');
        } else if (link.dataset.gvOriginalHref) {
          link.setAttribute('href', link.dataset.gvOriginalHref);
          if (link.dataset.gvOriginalType) link.setAttribute('type', link.dataset.gvOriginalType);
          else link.removeAttribute('type');
        }
      }
    };

    const check = () => {
      const waiting = !!document.querySelector('.gv-vault-wheel, [aria-busy="true"]');
      if (waiting) {
        if (restoreTimer) { clearTimeout(restoreTimer); restoreTimer = null; }
        setBusy(true);
      } else if (busy && !restoreTimer) {
        // Brief grace so back-to-back waits don't flicker the tab icon.
        restoreTimer = setTimeout(() => { restoreTimer = null; setBusy(false); }, 350);
      }
    };

    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-busy', 'class'],
    });
    return () => {
      observer.disconnect();
      if (restoreTimer) clearTimeout(restoreTimer);
      setBusy(false);
    };
  }, []);
  return null;
}
