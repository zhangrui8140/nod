import { useState } from 'react';
import { RotateCcw } from './common-icons';
import {
  AlertDialog,
  AlertDialogTrigger,
  Button,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Notice,
} from './ui';
import { Tooltip } from './tooltip';
import { errorMessage } from '../lib/api';
import { useLanguage } from '../hooks/use-language';

export function ResetChat({ onReset }: { onReset(): Promise<unknown> }) {
  const { tr } = useLanguage();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function reset() {
    setBusy(true);
    setError('');
    try {
      await onReset();
      setOpen(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AlertDialog open={open} onOpenChange={(value) => !busy && setOpen(value)}>
      <Tooltip content={tr('Reset chat', '重置对话')}>
        <AlertDialogTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={tr('Reset chat', '重置对话')}
              onClick={() => setError('')}
            />
          }
        >
          <RotateCcw size={16} />
        </AlertDialogTrigger>
      </Tooltip>
      <DialogContent className="delete-plan-dialog">
        <DialogTitle>{tr('Reset chat?', '确定重置对话？')}</DialogTitle>
        <DialogDescription>
          {tr(
            'Starts an empty chat and forgets every memory note and learned skill.',
            '清空当前对话，并清除所有记忆笔记和已学技能。',
          )}
          <span>
            {tr(
              'Running work stops. Past tasks, files, connected accounts, schedules and settings stay. Dev mode only.',
              '正在运行的任务将停止；历史任务、文件、已连接账号、定时任务和设置会保留。仅限开发模式。',
            )}
          </span>
        </DialogDescription>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="delete-plan-actions">
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
            {tr('Cancel', '取消')}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void reset()}>
            {busy ? tr('Resetting…', '正在重置…') : tr('Reset chat', '重置对话')}
          </Button>
        </div>
      </DialogContent>
    </AlertDialog>
  );
}
