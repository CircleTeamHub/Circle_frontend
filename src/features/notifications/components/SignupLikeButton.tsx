import { memo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/theme';

interface Props {
  name: string;
  /** 已经点过:实心大拇指,不能再点(点赞不可撤回)。 */
  liked: boolean;
  /** 活动未开放认可或名额已用完。 */
  disabled: boolean;
  busy: boolean;
  onPress: () => void;
  testID?: string;
}

const s = StyleSheet.create({
  button: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});

/** 报名列表每行右侧的点赞:点一下就给这位报名者点赞,不再进单独的选人弹层。 */
export const SignupLikeButton = memo(function SignupLikeButton({
  name,
  liked,
  disabled,
  busy,
  onPress,
  testID,
}: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const inactive = liked || disabled || busy;
  return (
    // 不用 disabled:被禁用的 Pressable 不接触摸,点击会落到外层整行,误开聊天。
    <Pressable
      testID={testID}
      onPress={() => { if (!inactive) onPress(); }}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={
        liked
          ? t('notifications.signupMgmt.recognizedTag')
          : t('notifications.signupMgmt.recognitionLike', { name })
      }
      accessibilityState={{ disabled: inactive, selected: liked, busy }}
      style={({ pressed }) => [
        s.button,
        {
          backgroundColor: liked ? colors.primaryLight : 'transparent',
          opacity: pressed ? 0.6 : disabled && !liked ? 0.35 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={colors.iconAccent} />
      ) : (
        <Ionicons
          name={liked ? 'thumbs-up' : 'thumbs-up-outline'}
          size={22}
          color={liked ? colors.iconAccent : colors.textSecondary}
        />
      )}
    </Pressable>
  );
});
