import { memo, useEffect, useRef } from 'react';
import { Animated, StyleSheet } from 'react-native';
import { Spacing, useTheme, withAlpha } from '@/theme';

interface Props {
  /** true 时淡入,变回 false 时慢慢淡出。 */
  active: boolean;
}

const FADE_IN_MS = 220;
const FADE_OUT_MS = 900;

const s = StyleSheet.create({
  // 铺满整行(盖住列表左右留白),内容不动:不像一张贴上去的卡片,也不会挤歪头像对齐。
  wash: {
    ...StyleSheet.absoluteFillObject,
    left: -Spacing.lg,
    right: -Spacing.lg,
  },
});

/**
 * 从通知点进来时,被点名的那条评论底下铺一层很淡的主色,停一会儿再自己褪掉 ——
 * 指出位置就够了,不留一块硬邦邦的色块。
 */
export const CommentHighlight = memo(function CommentHighlight({ active }: Props) {
  const { colors } = useTheme();
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animation = Animated.timing(opacity, {
      toValue: active ? 1 : 0,
      duration: active ? FADE_IN_MS : FADE_OUT_MS,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [active, opacity]);

  return (
    <Animated.View
      pointerEvents="none"
      testID="moment-comment-highlight"
      style={[s.wash, { opacity, backgroundColor: withAlpha(colors.primary, 0.12) }]}
    />
  );
});
