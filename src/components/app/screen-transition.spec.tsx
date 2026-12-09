import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';

type TransitionModule = typeof import('./screen-transition.web');

// 网页版页面切换动效。组件靠导航状态判断「被推入 / 返回后重新露出」，这里把导航状态换成可控的。
type StackState = { index: number; routes: { key: string }[] };
let mockState: StackState;
const mockListeners = new Set<() => void>();

jest.mock('@react-navigation/native', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    useNavigationState: (selector: (state: StackState) => unknown) =>
      useSyncExternalStore(
        (listener: () => void) => {
          mockListeners.add(listener);
          return () => mockListeners.delete(listener);
        },
        () => selector(mockState),
      ),
  };
});

// 内容就绪的时机由测试自己给：真实实现要看 DOM 里有没有文字。
let mockContentReady = () => {};
let mockStartup: boolean | undefined;
jest.mock('@/observability/web-screen-ready', () => ({
  __esModule: true,
  default: ({ children, onReady, startup }: { children: React.ReactNode; onReady?: () => void; startup?: boolean }) => {
    mockContentReady = onReady ?? (() => {});
    mockStartup = startup;
    return children;
  },
}));

function setStack(next: StackState) {
  act(() => {
    mockState = next;
    for (const listener of mockListeners) listener();
  });
}

// 组件在模块加载时注册点按监听；jest 的 RN 环境里没有 window.addEventListener，
// 先垫一个再加载模块，才能拿到那只监听来模拟「用户刚点了一下」。
let ScreenTransition: TransitionModule['ScreenTransition'];
let resolveEnterKind: TransitionModule['resolveEnterKind'];
let TRANSITION_MS: number;
let tap: () => void;
const originals = new Map<string, PropertyDescriptor | undefined>();
let reducedMotion = false;

// 导航器把页面藏起来（display:none）时它没有盒子。测试渲染器里没有 DOM：jest 的 View 是个类组件，
// ref 拿到的是它的实例，把网页上才有的 getClientRects 垫在原型上。
let hiddenByNavigator = false;
const viewPrototype = (View as unknown as { prototype: { getClientRects?: () => object[] } }).prototype;

function renderScreen(key: string, options?: { animation?: string; presentation?: string }) {
  return render(
    <ScreenTransition route={{ key }} options={options}>
      <Text>page</Text>
    </ScreenTransition>,
  );
}

/** 找到包着页面的那层壳的样式（页面文字的最近一层带 flex:1 的祖先）。 */
function motion(): Record<string, unknown> {
  let node = screen.getByText('page').parent;
  while (node) {
    const style = StyleSheet.flatten(node.props.style) as Record<string, unknown> | undefined;
    if (style?.flex === 1) return style;
    node = node.parent;
  }
  throw new Error('transition shell not found');
}

beforeAll(() => {
  // 假时钟整份用例共用一只：每条重装的话时钟归零，上一条的点按就「不会过期」了。
  jest.useFakeTimers();
  const addEventListener = jest.fn();
  Object.defineProperty(window, 'addEventListener', { configurable: true, value: addEventListener });
  ({ ScreenTransition, resolveEnterKind, TRANSITION_MS } = jest.requireActual<TransitionModule>('./screen-transition.web'));
  tap = addEventListener.mock.calls.find(([type]) => type === 'click')?.[1];
  Reflect.deleteProperty(window, 'addEventListener');
  viewPrototype.getClientRects = () => (hiddenByNavigator ? [] : [{}]);
});

afterAll(() => {
  jest.useRealTimers();
  delete viewPrototype.getClientRects;
});

beforeEach(() => {
  mockListeners.clear();
  reducedMotion = false;
  hiddenByNavigator = false;
  originals.set('matchMedia', Object.getOwnPropertyDescriptor(window, 'matchMedia'));
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: reducedMotion }),
  });
  // 让上一条用例的点按过期。
  jest.advanceTimersByTime(5000);
});

afterEach(() => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(window, key, descriptor);
    else Reflect.deleteProperty(window, key);
  }
  originals.clear();
});

test('screen options map onto the web entrance the same way native-stack reads them', () => {
  expect(resolveEnterKind(undefined)).toBe('push');
  expect(resolveEnterKind({ animation: 'slide_from_right' })).toBe('push');
  expect(resolveEnterKind({ presentation: 'fullScreenModal' })).toBe('rise');
  expect(resolveEnterKind({ presentation: 'transparentModal', animation: 'fade' })).toBe('fade');
  expect(resolveEnterKind({ animation: 'none' })).toBeNull();
});

test('a pushed screen stays hidden until its content arrives, then slides in and drops the animation', () => {
  // 导航器换状态的那次渲染里页面拿到的还是旧状态，紧接着才更新。
  mockState = { index: 0, routes: [{ key: 'list' }] };
  tap();
  renderScreen('chat');
  setStack({ index: 1, routes: [{ key: 'list' }, { key: 'chat' }] });
  expect(motion()).toMatchObject({ opacity: 0 });
  expect(motion().animationKeyframes).toBeUndefined();

  act(() => mockContentReady());
  expect(motion().animationKeyframes).toMatchObject({ from: { opacity: 0, transform: 'translate(32px, 0px)' } });

  act(() => {
    jest.advanceTimersByTime(TRANSITION_MS + 80);
  });
  expect(motion().animationKeyframes).toBeUndefined();
  expect(motion().opacity).toBeUndefined();
});

test('content that never reports ready is shown anyway', () => {
  mockState = { index: 0, routes: [{ key: 'list' }] };
  tap();
  renderScreen('map');
  setStack({ index: 1, routes: [{ key: 'list' }, { key: 'map' }] });
  expect(motion()).toMatchObject({ opacity: 0 });
  act(() => {
    jest.advanceTimersByTime(400);
  });
  expect(motion().animationKeyframes).toBeDefined();
});

test.each([
  ['the first screen of a stack', () => ({ index: 0, routes: [{ key: 'home' }] }), 'home', true],
  ['a stack built without a tap (opening a deep link)', () => ({ index: 1, routes: [{ key: 'list' }, { key: 'chat' }] }), 'chat', false],
])('%s appears without an entrance', (_, state, key, tapped) => {
  mockState = { index: 0, routes: [] };
  if (tapped) tap();
  renderScreen(key);
  setStack(state());
  expect(motion().animationKeyframes).toBeUndefined();
  expect(motion().opacity).toBeUndefined();
});

test('reduced motion and animation: none switch screens the old way', () => {
  mockState = { index: 0, routes: [{ key: 'list' }] };
  reducedMotion = true;
  tap();
  const first = renderScreen('chat');
  setStack({ index: 1, routes: [{ key: 'list' }, { key: 'chat' }] });
  expect(motion().opacity).toBeUndefined();
  first.unmount();

  reducedMotion = false;
  mockState = { index: 0, routes: [{ key: 'list' }] };
  tap();
  renderScreen('plain', { animation: 'none' });
  setStack({ index: 1, routes: [{ key: 'list' }, { key: 'plain' }] });
  expect(motion().opacity).toBeUndefined();
});

test('a screen that was covered slides back in when it is revealed, but not after a see-through sheet closes', () => {
  mockState = { index: 0, routes: [{ key: 'list' }] };
  renderScreen('list');
  setStack({ index: 0, routes: [{ key: 'list' }] });

  // 上面压了一页：导航器把这一页藏起来。
  hiddenByNavigator = true;
  setStack({ index: 1, routes: [{ key: 'list' }, { key: 'chat' }] });
  hiddenByNavigator = false;
  tap();
  setStack({ index: 0, routes: [{ key: 'list' }] });
  expect(motion().animationKeyframes).toMatchObject({ from: { transform: 'translate(-24px, 0px)' } });
  act(() => {
    jest.advanceTimersByTime(TRANSITION_MS + 80);
  });
  expect(motion().animationKeyframes).toBeUndefined();

  // 半屏聊天是透明弹层：下面这一页一直看得见，弹层收起后不该再播一遍。
  setStack({ index: 1, routes: [{ key: 'list' }, { key: 'quick-chat' }] });
  tap();
  setStack({ index: 0, routes: [{ key: 'list' }] });
  expect(motion().animationKeyframes).toBeUndefined();
});

test('the browser going back on its own (edge swipe, back button) does not stack a second transition', () => {
  mockState = { index: 0, routes: [{ key: 'list' }] };
  renderScreen('list');
  setStack({ index: 0, routes: [{ key: 'list' }] });
  hiddenByNavigator = true;
  tap();
  setStack({ index: 1, routes: [{ key: 'list' }, { key: 'chat' }] });
  hiddenByNavigator = false;
  act(() => {
    jest.advanceTimersByTime(3000);
  });
  setStack({ index: 0, routes: [{ key: 'list' }] });
  expect(motion().animationKeyframes).toBeUndefined();
});

test('a page tells its probe when content arrives and ends startup; a group shell with its own chrome does not end startup', () => {
  mockState = { index: 0, routes: [{ key: 'home' }] };
  const onReady = jest.fn();
  const page = render(
    <ScreenTransition route={{ key: 'home' }} onReady={onReady}>
      <Text>page</Text>
    </ScreenTransition>,
  );
  expect(mockStartup).toBe(true);
  act(() => mockContentReady());
  expect(onReady).toHaveBeenCalledTimes(1);
  page.unmount();

  // (tabs) 这类分组外壳里有常驻的 tab 栏：它有字不等于页面出来了，启动看门狗要等到真正的页面。
  mockState = { index: 0, routes: [{ key: '(tabs)' }] };
  renderScreen('(tabs)');
  expect(mockStartup).toBe(false);
});

test('a see-through sheet that was covered by a full-screen page comes back without a card transition', () => {
  const sheet = { presentation: 'transparentModal', animation: 'fade' };
  mockState = { index: 1, routes: [{ key: 'list' }, { key: 'quick-chat' }] };
  renderScreen('quick-chat', sheet);
  setStack({ index: 1, routes: [{ key: 'list' }, { key: 'quick-chat' }] });

  // 半屏聊天里点「转账」：全屏页盖上来，导航器把半屏藏起来。回来时半屏连同它的暗色背景
  // 要原样出现，整层从透明滑进来会把底下的页面闪出来。
  hiddenByNavigator = true;
  setStack({ index: 2, routes: [{ key: 'list' }, { key: 'quick-chat' }, { key: 'chat-sheet' }] });
  hiddenByNavigator = false;
  tap();
  setStack({ index: 1, routes: [{ key: 'list' }, { key: 'quick-chat' }] });
  expect(motion().animationKeyframes).toBeUndefined();
});
