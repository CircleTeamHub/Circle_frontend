import { useIsFocused } from '@react-navigation/native';
import { useEffect } from 'react';

import { useAuthStore } from '@/stores/authStore';

const EXPORTED_SCRIPT = /^\/_expo\/static\/js\/web\/[\w.+()[\]-]+-[a-f0-9]{32}\.js$/i;
const INITIAL_DELAY_MS = 1500;
// 四百多个页面分包每个只有几 KB，一个个排队取要好几分钟，这期间头一回进哪个页面都得现等网络。
// 三路并发：小包几秒钟取完，又不至于和接口请求抢同一条连接。
const CONCURRENCY = 3;
const LOAD_TIMEOUT_MS = 30_000;

function readAssets(): string[] {
  const metadata = document.getElementById('windnote-web-prefetch-assets');
  if (metadata?.getAttribute('type') !== 'application/json' || !metadata.textContent) {
    return [];
  }

  try {
    const assets: unknown = JSON.parse(metadata.textContent);
    if (Array.isArray(assets)) {
      const paths = assets.filter(
        (asset): asset is string => typeof asset === 'string' && EXPORTED_SCRIPT.test(asset)
      );
      return [...new Set(paths)].map((path) => location.origin + path);
    }
  } catch {
    // Optional export metadata can be ignored if malformed.
  }
  return [];
}

export default function WebRoutePrefetch() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const isLoading = useAuthStore((state) => state.isLoading);
  const webSessionInvalidated = useAuthStore((state) => state.webSessionInvalidated);
  const onboardingRequired = useAuthStore((state) => state.onboardingRequired);
  const isFocused = useIsFocused();

  useEffect(() => {
    if (
      !isAuthenticated ||
      isLoading ||
      webSessionInvalidated ||
      onboardingRequired ||
      !isFocused ||
      typeof document === 'undefined'
    ) {
      return;
    }

    const assets = readAssets();
    if (assets.length === 0) return;

    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    const canPreload = () => document.visibilityState === 'visible' && !connection?.saveData;
    const queue = [...assets];
    let startTimer: ReturnType<typeof setTimeout> | undefined;
    const pending = new Map<HTMLLinkElement, { href: string; timer: ReturnType<typeof setTimeout> }>();

    function release(link: HTMLLinkElement, keep: boolean) {
      clearTimeout(pending.get(link)?.timer);
      pending.delete(link);
      link.onload = null;
      link.onerror = null;
      if (!keep) link.remove();
    }

    function preloadNext() {
      if (!canPreload()) return;

      const scriptPreloads = document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="preload"][as="script"]'
      );
      const preloadedHrefs = new Set(Array.from(scriptPreloads, (link) => link.href));

      while (pending.size < CONCURRENCY && queue.length > 0) {
        const href = queue.shift() as string;
        if (
          preloadedHrefs.has(href) ||
          performance.getEntriesByName(href, 'resource').length > 0
        ) {
          continue;
        }

        const link = document.createElement('link');
        link.rel = 'preload';
        link.as = 'script';
        link.href = href;
        link.setAttribute('fetchpriority', 'low');

        const finish = (loaded: boolean) => {
          release(link, loaded);
          preloadNext();
        };

        link.onload = () => finish(true);
        link.onerror = () => finish(false);
        pending.set(link, { href, timer: setTimeout(() => finish(false), LOAD_TIMEOUT_MS) });
        document.head.append(link);
      }
    }

    function stop() {
      clearTimeout(startTimer);
      // 没取完的放回队首，回到前台接着取。
      const unfinished = [...pending.entries()];
      for (const [link] of unfinished) release(link, false);
      queue.unshift(...unfinished.map(([, entry]) => entry.href));
    }

    function updateVisibility() {
      stop();
      if (queue.length > 0 && canPreload()) {
        startTimer = setTimeout(preloadNext, INITIAL_DELAY_MS);
      }
    }

    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    return () => {
      document.removeEventListener('visibilitychange', updateVisibility);
      stop();
    };
  }, [isAuthenticated, isLoading, webSessionInvalidated, onboardingRequired, isFocused]);

  return null;
}
