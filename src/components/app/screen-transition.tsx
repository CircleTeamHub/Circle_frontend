import React from 'react';
import WebScreenReady from '@/observability/web-screen-ready';
import type { ScreenTransitionProps } from '@/types/screen-transition';

/**
 * 每个页面外面的那层壳。原生端的页面切换由 native-stack 自己做，这里不加动效，
 * 只把「内容就绪」的回调原样交给 WebScreenReady（原生端它是透传）；网页版见 screen-transition.web.tsx。
 */
export const ScreenTransition: React.FC<ScreenTransitionProps> = ({ onReady, children }) => (
  <WebScreenReady onReady={onReady}>{children}</WebScreenReady>
);
