'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Pencil } from 'lucide-react';
import { updateTaskAction, type TaskActionState } from '@/lib/actions/tasks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Assignee } from './assign-task-dialog';
import { fromDatetimeLocalValue, toDatetimeLocalValue } from '@/lib/format-date';
import { TaskFormError } from './task-leave-error';

export type EditableTask = {
  id: string;
  title: string;
  description: string | null;
  assigned_to: string;
  deadline: string;
  star_reward?: number | null;
  star_penalty?: number | null;
};

export function EditTaskDialog({ task, assignees }: { task: EditableTask; assignees: Assignee[] }) {
  const t = useTranslations('tasks');
  const tCommon = useTranslations('common');
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState<TaskActionState, FormData>(
    async (prev, formData) => {
      const deadline = formData.get('deadline');
      if (typeof deadline === 'string' && deadline) {
        formData.set('deadline', fromDatetimeLocalValue(deadline));
      }
      const result = await updateTaskAction(prev, formData);
      if (!result?.error) {
        setOpen(false);
      }
      return result;
    },
    undefined,
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t('editTask')}
            className="border-au-line bg-au-card text-au-ink hover:bg-au-card-2"
          />
        }
      >
        <Pencil className="size-3.5" />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('editTask')}</DialogTitle>
        </DialogHeader>
        <form action={formAction} className="flex flex-col gap-4">
          <input type="hidden" name="id" value={task.id} />
          <div className="flex flex-col gap-2">
            <Label htmlFor={`title-${task.id}`}>{t('titleLabel')}</Label>
            <Input
              id={`title-${task.id}`}
              name="title"
              defaultValue={task.title}
              required
              maxLength={200}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`description-${task.id}`}>{t('descriptionLabel')}</Label>
            <Textarea
              id={`description-${task.id}`}
              name="description"
              defaultValue={task.description ?? ''}
              maxLength={2000}
              rows={3}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`assignedTo-${task.id}`}>{t('assignee')}</Label>
            <Select name="assignedTo" defaultValue={task.assigned_to}>
              <SelectTrigger id={`assignedTo-${task.id}`} className="w-full">
                <SelectValue>
                  {(value: string) => {
                    const person = assignees.find((a) => a.id === value);
                    return person ? `${person.first_name} ${person.last_name}` : value;
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {assignees.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.first_name} {a.last_name}
                    {a.away ? <span className="text-au-muted"> ({t('onLeaveTag')})</span> : null}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`deadline-${task.id}`}>{t('deadline')}</Label>
            <Input
              id={`deadline-${task.id}`}
              name="deadline"
              type="datetime-local"
              defaultValue={toDatetimeLocalValue(task.deadline)}
              required
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`starReward-${task.id}`}>{t('starReward')}</Label>
            <Input
              id={`starReward-${task.id}`}
              name="starReward"
              type="number"
              min={0}
              step={1}
              defaultValue={(task.star_reward ?? 0) || ''}
              placeholder="0"
            />
            <p className="text-xs text-au-muted">{t('starRewardHint')}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`starPenalty-${task.id}`}>{t('starPenalty')}</Label>
            <Input
              id={`starPenalty-${task.id}`}
              name="starPenalty"
              type="number"
              min={0}
              step={1}
              defaultValue={(task.star_penalty ?? 0) || ''}
              placeholder="0"
            />
            <p className="text-xs text-au-muted">{t('starPenaltyHint')}</p>
          </div>
          <TaskFormError state={state} />
          <DialogFooter>
            <Button type="submit" disabled={isPending}>
              {isPending ? tCommon('loading') : t('saveChanges')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
