import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { markWebStartupStage } from './web-startup';

interface Props {
  children: ReactNode;
  onReady?: () => void;
  /** 内容出现算不算「启动完成」。分组外壳里有 tab 栏这类常驻界面，它们有字不等于页面出来了。 */
  startup?: boolean;
}

export default function WebScreenReady({ children, onReady, startup = true }: Props) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    // Expo 55's async route fallback is null. Navigation wrappers commit before
    // route code arrives, so wait for actual text or a visible page control.
    let ready = false;
    const observer = new MutationObserver(check);
    function check() {
      if (ready || (!node?.textContent?.trim() && !node?.querySelector('input,textarea,img,canvas,svg,[role="progressbar"]'))) return;
      ready = true;
      observer.disconnect();
      if (startup) markWebStartupStage('page');
      onReady?.();
    }
    observer.observe(node, { childList: true, subtree: true, characterData: true });
    check();
    return () => observer.disconnect();
  }, [onReady, startup]);
  return <div ref={root} style={{ display: 'contents' }}>{children}</div>;
}
