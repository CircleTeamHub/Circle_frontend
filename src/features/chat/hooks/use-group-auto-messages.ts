import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchGroupAutoMessages } from '@/chat-core/api';
import type { ChatGroupAutoMessagesDto } from '@/chat-core/protocol';
import { getApiErrorMessage } from '@/services/api/errors';
import { reportHandledFailure } from '@/observability/report-failure';
import { useAuthStore } from '@/stores/authStore';

export interface GroupAutoMessagesState {
  /** 服务端确认过的设置;首次加载完成前为 null。 */
  settings: ChatGroupAutoMessagesDto | null;
  loading: boolean;
  /** 已经过 getApiErrorMessage 的可展示文案。 */
  loadError: string | null;
  reload: () => Promise<void>;
  /** 保存成功后用服务端回包覆盖。 */
  applySettings: (next: ChatGroupAutoMessagesDto) => void;
}

/**
 * 入群欢迎语页与关键词自动回复页共用的加载逻辑。
 * 旧请求晚到(重试、切号)按序号与 sessionEpoch 丢弃,不会把别的账号/旧结果写进来。
 */
export function useGroupAutoMessages(conversationID: string): GroupAutoMessagesState {
  const { t } = useTranslation();
  const sessionEpoch = useAuthStore((state) => state.sessionEpoch);
  const [settings, setSettings] = useState<ChatGroupAutoMessagesDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const reload = useCallback(async () => {
    const request = ++requestRef.current;
    const isCurrent = () =>
      request === requestRef.current &&
      useAuthStore.getState().sessionEpoch === sessionEpoch;
    setLoading(true);
    setLoadError(null);
    try {
      const next = await fetchGroupAutoMessages(conversationID);
      if (!isCurrent()) return;
      setSettings(next);
    } catch (error) {
      if (!isCurrent()) return;
      reportHandledFailure('groupAutoMessages', 'load', error);
      setLoadError(
        getApiErrorMessage(
          error,
          t('groupAutoMessages.loadFailed', { defaultValue: '自动消息设置加载失败' }),
        ),
      );
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [conversationID, sessionEpoch, t]);

  useEffect(() => {
    void reload();
    return () => {
      requestRef.current += 1;
    };
  }, [reload]);

  return { settings, loading, loadError, reload, applySettings: setSettings };
}
