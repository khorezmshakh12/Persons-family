'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GLASS_CARD } from '@/lib/glass';
import { cn } from '@/lib/utils';
import { isChunkLoadError, isNetworkError, reloadOnceForChunkError, retryOnNetworkError } from '@/lib/chunk-error';
import { reportClientError } from '@/components/app-shell/error-reporter';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('common');

  // Route-segment errors don't reach the server's own request logs (the
  // render already failed client-side), so this is the only place they'd
  // otherwise be lost entirely.
  useEffect(() => {
    console.error('Route error boundary caught:', error);
    // Errors a boundary catches never reach window.onerror — report them here.
    if (!isChunkLoadError(error)) reportClientError(`[boundary] ${error.message}${error.digest ? ` (${error.digest})` : ''}`, error.stack);
    // A tab left open across a deploy holds JS chunk URLs from the old
    // build; the next soft navigation that needs a chunk not in that tab's
    // cache 404s against the new deployment and lands here. "Try again"
    // alone re-renders the same stale bundle and fails the same way, so
    // reload the page outright instead of showing the generic error card.
    if (isChunkLoadError(error)) reloadOnceForChunkError();
    // A background server action that lost its network request — retry the
    // render quietly instead of taking the whole page down.
    else if (isNetworkError(error)) return retryOnNetworkError(reset);
  }, [error, reset]);

  return (
    // Opaque dark ground on purpose: this boundary sits above the (app)
    // layout, so when it catches it also unmounts <DynamicBackground>. Without
    // a ground of its own the translucent glass card lands on the default
    // light <body> — white-on-white, indistinguishable from a blank screen.
    <div className="flex min-h-screen items-center justify-center bg-au-card p-6 text-au-ink">
      <div className={cn(GLASS_CARD, 'flex max-w-md flex-col items-center gap-4 p-8 text-center')}>
        <div className="m50-float flex size-14 items-center justify-center rounded-full border border-red-400/30 bg-red-500/15">
          <AlertTriangle className="size-7 text-red-700" />
        </div>
        <h2 className="font-heading text-lg font-semibold text-au-ink">
          {t('errorTitle')}
        </h2>
        <p className="text-sm text-au-muted">{t('errorDescription')}</p>
        <Button onClick={() => reset()} className="mt-2">
          {t('tryAgain')}
        </Button>
      </div>
    </div>
  );
}
