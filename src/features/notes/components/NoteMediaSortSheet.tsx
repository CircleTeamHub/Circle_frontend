import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheetModal, BottomSheetScrollView } from '@/components/ui/bottom-sheet-modal';
import { Radius, Spacing, Typography, useTheme } from '@/theme';
import type { NoteMediaType } from '@/features/notes/types';

export interface NoteMediaSortItem {
  clientId: string;
  type: NoteMediaType;
  thumbUri?: string | null;
}

interface Props {
  visible: boolean;
  items: NoteMediaSortItem[];
  onClose: () => void;
  /** 松手落位后回传这一组的新顺序;面板直接按传回来的 items 重画。 */
  onReorder: (orderedClientIds: string[]) => void;
}

// 行高固定,拖动时按行高换算落在第几位。
const ROW_HEIGHT = 64;
const DROP_DURATION = 120;

type DragMeta = { clientId: string; startIndex: number; activeIndex: number };

/** 笔记编辑页同一组图片/视频的拖动排序面板(11.16 测试清单第 20 条),手感与内容块排序一致。 */
export function NoteMediaSortSheet({ visible, items, onClose, onReorder }: Props) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [drag, setDrag] = useState<DragMeta | null>(null);
  const dragY = useRef(new Animated.Value(0)).current;
  const dragRef = useRef<DragMeta | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const respondersRef = useRef(new Map<string, ReturnType<typeof PanResponder.create>>());

  const finish = useCallback(() => {
    const meta = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!meta || meta.activeIndex === meta.startIndex) return;
    const ids = itemsRef.current.map((item) => item.clientId);
    const from = ids.indexOf(meta.clientId);
    if (from < 0) return;
    ids.splice(from, 1);
    ids.splice(meta.activeIndex, 0, meta.clientId);
    onReorderRef.current(ids);
  }, []);

  // 先把被拖的行滑进空位再提交新顺序,提交那一刻每行都已在最终位置,不会跳一下。
  const settle = useCallback(() => {
    const meta = dragRef.current;
    if (!meta) return;
    Animated.timing(dragY, {
      toValue: (meta.activeIndex - meta.startIndex) * ROW_HEIGHT,
      duration: DROP_DURATION,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start(() => {
      if (dragRef.current === meta) finish();
    });
  }, [dragY, finish]);

  const responderFor = useCallback((clientId: string) => {
    const cached = respondersRef.current.get(clientId);
    if (cached) return cached;
    const responder = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderGrant: () => {
        const startIndex = itemsRef.current.findIndex((item) => item.clientId === clientId);
        if (startIndex < 0) return;
        const meta = { clientId, startIndex, activeIndex: startIndex };
        dragRef.current = meta;
        dragY.setValue(0);
        setDrag(meta);
      },
      onPanResponderMove: (_event, gesture) => {
        const meta = dragRef.current;
        if (!meta) return;
        const last = itemsRef.current.length - 1;
        const activeIndex = Math.max(0, Math.min(last, Math.round(meta.startIndex + gesture.dy / ROW_HEIGHT)));
        if (activeIndex !== meta.activeIndex) {
          meta.activeIndex = activeIndex;
          setDrag({ ...meta });
        }
        const minDy = -meta.startIndex * ROW_HEIGHT;
        const maxDy = (last - meta.startIndex) * ROW_HEIGHT;
        dragY.setValue(Math.max(minDy, Math.min(maxDy, gesture.dy)));
      },
      onPanResponderRelease: settle,
      onPanResponderTerminate: settle,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
    });
    respondersRef.current.set(clientId, responder);
    return responder;
  }, [dragY, settle]);

  useEffect(() => {
    if (visible) return;
    dragRef.current = null;
    setDrag(null);
  }, [visible]);

  const rowShift = (index: number) => {
    if (!drag || index === drag.startIndex) return 0;
    if (drag.activeIndex > drag.startIndex && index > drag.startIndex && index <= drag.activeIndex) return -ROW_HEIGHT;
    if (drag.activeIndex < drag.startIndex && index >= drag.activeIndex && index < drag.startIndex) return ROW_HEIGHT;
    return 0;
  };

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      sheetStyle={[s.sheet, { backgroundColor: colors.surface, paddingBottom: Math.max(insets.bottom, Spacing.lg) }]}
    >
      <View style={[s.handle, { backgroundColor: colors.surfaceBorder }]} />
      <View style={s.header}>
        <Text style={[s.title, { color: colors.text }]}>
          {t('notes.edit.mediaSort.title', { defaultValue: '调整顺序' })}
        </Text>
        <Pressable
          onPress={onClose}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('common.close', { defaultValue: '关闭' })}
        >
          <Ionicons name="close" size={24} color={colors.textSecondary} />
        </Pressable>
      </View>
      <Text style={[s.hint, { color: colors.textSecondary }]}>
        {t('notes.edit.mediaSort.hint', { defaultValue: '按住左侧把手上下拖动' })}
      </Text>
      <BottomSheetScrollView style={s.list} scrollEnabled={drag === null} showsVerticalScrollIndicator={false}>
        {items.map((item, index) => {
          const dragging = drag?.clientId === item.clientId;
          const label = `${item.type === 'VIDEO'
            ? t('notes.edit.composer.video', { defaultValue: '视频' })
            : t('notes.edit.composer.image', { defaultValue: '图片' })} ${index + 1}`;
          const shift = rowShift(index);
          return (
            <Animated.View
              key={item.clientId}
              testID="note-media-sort-row"
              style={[
                s.row,
                { borderBottomColor: colors.divider, backgroundColor: colors.surface },
                dragging
                  ? { backgroundColor: colors.surfaceMuted, borderRadius: Radius.md, zIndex: 2, transform: [{ translateY: dragY }] }
                  : shift ? { transform: [{ translateY: shift }] } : null,
              ]}
            >
              <View
                style={[s.dragHandle, { backgroundColor: colors.background }]}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={t('notes.edit.composer.reorderA11y', { defaultValue: '调整{{label}}的位置', label })}
                accessibilityValue={{ text: `${index + 1} / ${items.length}` }}
                {...responderFor(item.clientId).panHandlers}
              >
                <Ionicons name="reorder-three-outline" size={24} color={colors.textSecondary} />
              </View>
              {item.thumbUri ? (
                <Image source={{ uri: item.thumbUri }} style={s.thumb} contentFit="cover" />
              ) : (
                <View style={[s.thumb, s.thumbFallback, { backgroundColor: colors.background }]}>
                  <Ionicons
                    name={item.type === 'VIDEO' ? 'videocam-outline' : 'image-outline'}
                    size={20}
                    color={colors.iconAccent}
                  />
                </View>
              )}
              <Text style={[s.label, { color: colors.text }]} numberOfLines={1}>{label}</Text>
            </Animated.View>
          );
        })}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

const s = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    maxHeight: '78%',
  },
  handle: { alignSelf: 'center', width: 42, height: 4, borderRadius: 2, marginBottom: Spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...Typography.h3 },
  hint: { ...Typography.small, marginTop: Spacing.xs, marginBottom: Spacing.sm },
  list: { maxHeight: 448 },
  row: {
    height: ROW_HEIGHT,
    paddingHorizontal: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dragHandle: { width: 44, height: 44, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  thumb: { width: 48, height: 48, borderRadius: Radius.sm },
  thumbFallback: { alignItems: 'center', justifyContent: 'center' },
  label: { flex: 1, ...Typography.body, fontWeight: '600' },
});
