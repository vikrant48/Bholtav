import { Alert } from 'react-native';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useSetBlocked } from './queries';

export interface BlockResult {
  tone: 'success' | 'error';
  message: string;
}

/**
 * Block / Unblock with a confirmation that explains the effect (no contact either way, their items
 * hidden; they are not told). `onResult` receives the text to show afterwards.
 */
export function useBlockToggle(onResult: (result: BlockResult) => void) {
  const { t } = useI18n();
  const readError = useApiErrorReader();
  const setBlocked = useSetBlocked();

  const confirm = (user: { id: string; name: string | null }, block: boolean) => {
    const { name } = user;
    const title = block
      ? name === null
        ? t('block.confirm.title_generic')
        : t('block.confirm.title', { name })
      : name === null
        ? t('block.unblock_confirm.title_generic')
        : t('block.unblock_confirm.title', { name });
    Alert.alert(title, block ? t('block.confirm.body') : t('block.unblock_confirm.body'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: block ? t('block.confirm.confirm') : t('block.unblock_confirm.confirm'),
        style: block ? 'destructive' : 'default',
        onPress: () => {
          setBlocked.mutate(
            { userId: user.id, blocked: block },
            {
              onSuccess: () => {
                onResult({
                  tone: 'success',
                  message: block ? t('block.blocked') : t('block.unblocked'),
                });
              },
              onError: (error) => {
                onResult({ tone: 'error', message: readError(error).message });
              },
            },
          );
        },
      },
    ]);
  };

  return { confirm, pending: setBlocked.isPending };
}
