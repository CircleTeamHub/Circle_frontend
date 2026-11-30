import { useNavigationState } from '@react-navigation/native';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import WebScreenReady from '@/observability/web-screen-ready';
import type {
  ScreenEnterKind,
  ScreenTransitionOptions,
  ScreenTransitionProps,
} from '@/types/screen-transition';

/**
 * 网页版的页面切换动效。
 *
 * native-stack 在网页上没有原生实现：新页面是直接把上一页 display:none 换掉的，没有任何
 * 过渡，点进去、退回来都是硬切。这里给每个页面套一层，在它「出现」的那一刻播一段入场：
 *   - 推入的新页面：从右侧滑进来 + 淡入；
 *   - 返回后重新露出的页面：从左侧滑回来 + 淡入；
 *   - 模态页：从下方升起；声明了 animation: 'fade' 的页面只淡入。
 * 用 CSS 关键帧而不是 Animated：transform / opacity 的 CSS 动画跑在合成线程，新页面还在
 * 主线程上渲染列表时动画也不掉帧；Animated 在网页上是 JS 逐帧改样式，会跟着一起卡。
 *
 * 动效只在播的那 TRANSITION_MS 里挂着，播完就摘：留着的话，页面每次从 display:none 变回可见
 * （切 tab）浏览器都会把它重播一遍，transform 还会把里面 position: fixed 的元素圈住。
 */
export const TRANSITION_MS = 240;
const CONTENT_WAIT_MS = 400;
const EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

// 只有用户刚在页面里点了一下（或按了键）引起的跳转才播：
//   - 打开网址直达深层页面时，栈是一次性建好的，不该播推入；
//   - 浏览器自己的返回（iOS 边缘右滑、后退键）已经带着系统的滑动过渡，再叠一段会闪一下。
const RECENT_INPUT_MS = 1000;
let lastInputAt = Number.NEGATIVE_INFINITY;
function markInput(): void {
  lastInputAt = performance.now();
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const capture = { capture: true, passive: true };
  // pointerup 也要听：带滑动手势的行（会话列表）在手指抬起时就跳转了，早于 click。
  // 滚动和系统的边缘右滑以 pointercancel 收尾，不会被算进来。
  window.addEventListener('pointerup', markInput, capture);
  window.addEventListener('click', markInput, capture);
  window.addEventListener('keydown', markInput, capture);
}

function canAnimate(): boolean {
  if (performance.now() - lastInputAt > RECENT_INPUT_MS) return false;
  // 系统开了「减弱动态效果」就硬切，和改之前一样。
  return !(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/** 和 native-stack 认的 screenOptions 对齐：页面声明了什么，网页上就播对应的那一种。 */
export function resolveEnterKind(options: ScreenTransitionOptions | undefined): ScreenEnterKind | null {
  if (options?.animation === 'none') return null;
  if (options?.animation === 'fade') return 'fade';
  if (options?.animation === 'slide_from_bottom' || options?.animation === 'fade_from_bottom') return 'rise';
  if (options?.presentation !== undefined && options.presentation !== 'card') return 'rise';
  return 'push';
}

export const ScreenTransition: React.FC<ScreenTransitionProps> = ({ route, options, onReady, children }) => {
  // 注意：导航器换状态的那一次渲染里，这两个值还是旧的（react-navigation 在 layout effect 里才
  // 更新并通知），紧接着同步重渲染一次才是新的 —— 都在首次绘制之前。所以新页面挂载时
  // isTop 是 false，「第一次成为栈顶」才是它被推入的时刻。
  const index = useNavigationState((state) => state.routes.findIndex((item) => item.key === route.key));
  const isTop = useNavigationState((state) => state.routes[state.index]?.key === route.key);
  const node = useRef<View>(null);
  const [wasTop, setWasTop] = useState(false);
  // 推入动效：undefined = 还没成为过栈顶；null = 不播（栈底页、直达网址、减弱动效）。
  const [enterKind, setEnterKind] = useState<ScreenEnterKind | null | undefined>(undefined);
  const [contentReady, setContentReady] = useState(false);
  const [entered, setEntered] = useState(false);
  const [popping, setPopping] = useState(false);
  const [covered, setCovered] = useState(false);

  if (wasTop !== isTop) {
    setWasTop(isTop);
    if (isTop) {
      // 第一次成为栈顶 = 被推入；栈底那一页（index 0）是随导航器一起出现的，不算。
      const pushKind = enterKind === undefined && index > 0 ? resolveEnterKind(options) : null;
      if (enterKind === undefined) setEnterKind(canAnimate() ? pushKind : null);
      // 之前被别的页面盖住、现在重新露出 = 返回。只有普通页面播：半屏这类弹层带着自己的
      // 暗色背景，整层从透明滑回来会把底下的页面闪出来。
      if (pushKind === null && covered && canAnimate() && resolveEnterKind(options) === 'push') setPopping(true);
      setCovered(false);
    }
  }

  useLayoutEffect(() => {
    if (isTop) return;
    // 被透明弹层（半屏聊天）盖住时这一页一直看得见，弹层收起后不该再播一遍：
    // 只有真的被导航器藏起来（display:none，没有盒子）才算被盖住过。
    const element = node.current as unknown as HTMLElement | null;
    if (element?.getClientRects().length === 0) setCovered(true);
  }, [isTop]);

  const entering = enterKind != null && !entered;
  useEffect(() => {
    if (!entering) return;
    // 页面代码是按需加载的分包：内容到了才开始播，不然滑进来的是一张空白页。
    // 等不到（网络慢，或页面上没有可判定的内容）就不再藏着，照常播。
    const timer = setTimeout(
      () => (contentReady ? setEntered(true) : setContentReady(true)),
      contentReady ? TRANSITION_MS + 80 : CONTENT_WAIT_MS,
    );
    return () => clearTimeout(timer);
  }, [entering, contentReady]);

  useEffect(() => {
    if (!popping) return;
    const timer = setTimeout(() => setPopping(false), TRANSITION_MS + 80);
    return () => clearTimeout(timer);
  }, [popping]);

  const handleReady = useCallback(() => {
    setContentReady(true);
    onReady?.();
  }, [onReady]);

  let motion: ViewStyle | null = null;
  if (enterKind != null && !entered) motion = contentReady ? styles[enterKind] : styles.hold;
  else if (popping) motion = styles.pop;

  return (
    <View ref={node} style={[styles.screen, motion]}>
      {/* 只有带探针的页面（传了 onReady）才算启动完成：分组外壳自带 tab 栏，内容还没到就有字了。 */}
      <WebScreenReady onReady={handleReady} startup={onReady !== undefined}>
        {children}
      </WebScreenReady>
    </View>
  );
};

function enter(from: string): ViewStyle {
  // animationKeyframes 等是 react-native-web 的样式扩展，RN 的类型里没有。
  return {
    animationKeyframes: { from: { opacity: 0, transform: from }, to: { opacity: 1, transform: 'translate(0px, 0px)' } },
    animationDuration: `${TRANSITION_MS}ms`,
    animationTimingFunction: EASING,
    animationFillMode: 'both',
  } as unknown as ViewStyle;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  hold: { opacity: 0 },
  push: enter('translate(32px, 0px)'),
  pop: enter('translate(-24px, 0px)'),
  rise: enter('translate(0px, 40px)'),
  fade: enter('translate(0px, 0px)'),
});
