import type { ReactNode } from 'react';

/** 页面入场动效的种类：推入、返回后重新露出、从下方升起（模态）、淡入。 */
export type ScreenEnterKind = 'push' | 'pop' | 'rise' | 'fade';

/** 只取导航器 screenOptions 里决定动效的两项。 */
export interface ScreenTransitionOptions {
  animation?: string;
  presentation?: string;
}

export interface ScreenTransitionProps {
  route: { key: string };
  options?: ScreenTransitionOptions;
  /** 页面内容真正出现在屏幕上时回调（网页版；页面代码是按需加载的，晚于外壳挂载）。 */
  onReady?: () => void;
  children: ReactNode;
}
