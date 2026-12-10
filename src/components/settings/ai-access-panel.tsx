'use client';

import { useState, useTransition, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Bot, Check, Copy, KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import { useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { CHIP_BAD, CHIP_INFO, CHIP_NEUTRAL, CHIP_OK, INPUT, SURFACE_INSET } from '@/lib/glass';
import { createApiKeyAction, revokeApiKeyAction, setAiLevelAction, type AiAccessData } from '@/lib/actions/ai-access';
import type { AiLevel } from '@/lib/api/core';

const BTN =
  'inline-flex items-center justify-center gap-1.5 rounded-au-ctl px-3.5 h-9 text-sm font-semibold transition active:scale-[.97] disabled:opacity-50 disabled:pointer-events-none';
const LEVELS: AiLevel[] = ['off', 'read', 'edit'];
const LEVEL_CHIP: Record<AiLevel, string> = { off: CHIP_BAD, read: CHIP_INFO, edit: CHIP_OK };

const CLIENTS = ['desktop', 'code', 'rest'] as const;
const CLIENT_LABEL: Record<(typeof CLIENTS)[number], string> = { desktop: 'Claude Desktop / Cursor', code: 'Claude Code', rest: 'REST API' };

const noop = () => () => {};
const originNow = () => window.location.origin;

function CopyBox({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className={cn(SURFACE_INSET, 'flex items-start gap-2 p-3')}>
      <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-5 whitespace-pre-wrap break-all text-au-ink">{text}</pre>
      <button
        type="button"
        aria-label={label}
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          });
        }}
        className="grid size-8 shrink-0 place-items-center rounded-au-ctl text-au-muted hover:bg-au-card hover:text-au-ink"
      >
        {done ? <Check className="size-4 text-au-ok" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      </button>
    </div>
  );
}

export function AiAccessPanel({ data }: { data: AiAccessData }) {
  const t = useTranslations('aiAccess');
  const router = useRouter();
  const [busy, start] = useTransition();
  const [name, setName] = useState('');
  const tRole = useTranslations('staff.roles');
  const [fresh, setFresh] = useState<string | null>(null);
  const [client, setClient] = useState<(typeof CLIENTS)[number]>('desktop');
  const origin = useSyncExternalStore(noop, originNow, () => '');
  const url = `${origin}/staff/api/mcp`;
  const keyShown = fresh ?? 'psk_…';

  const create = () =>
    start(async () => {
      const r = await createApiKeyAction(name || t('defaultName'));
      if (r.error || !r.key) return void toast.error(t(`err.${r.error ?? 'saveFailed'}`));
      setFresh(r.key);
      setName('');
      router.refresh();
    });
  const revoke = (id: string) =>
    start(async () => {
      const r = await revokeApiKeyAction(id);
      if (r.error) return void toast.error(t(`err.${r.error}`));
      toast.success(t('revoked'));
      router.refresh();
    });
  const setLevel = (userId: string, level: AiLevel) =>
    start(async () => {
      const r = await setAiLevelAction(userId, level);
      if (r.error) return void toast.error(t(`err.${r.error}`));
      toast.success(t('saved'));
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-6">
      {/* My access */}
      <div className="flex flex-wrap items-center gap-3">
        <Bot className="size-5 text-au-accent" aria-hidden />
        <span className="text-sm text-au-muted">{t('myLevel')}</span>
        <span className={LEVEL_CHIP[data.level]}>{t(`level.${data.level}`)}</span>
        <span className="text-xs text-au-muted">{t(`levelHint.${data.level}`)}</span>
      </div>

      {data.level !== 'off' && (
        <>
          {/* Keys */}
          <section className="flex flex-col gap-3">
            <h3 className="flex items-center gap-2 text-sm font-bold text-au-ink">
              <KeyRound className="size-4" aria-hidden />
              {t('keys')}
            </h3>
            {data.keys.length === 0 && <p className="text-sm text-au-muted">{t('noKeys')}</p>}
            {data.keys.map((k) => (
              <div key={k.id} className={cn(SURFACE_INSET, 'flex flex-wrap items-center gap-3 px-3 py-2')}>
                <span className="font-semibold text-au-ink">{k.name}</span>
                <code className="text-xs text-au-muted">{k.prefix}…</code>
                <span className="text-xs text-au-muted">
                  {k.last_used_at ? t('lastUsed', { at: k.last_used_at.slice(0, 16) }) : t('neverUsed')}
                </span>
                <button type="button" disabled={busy} onClick={() => revoke(k.id)} className={cn(BTN, 'ms-auto h-8 px-2.5 text-au-bad hover:bg-au-bad-soft')}>
                  <Trash2 className="size-4" aria-hidden />
                  {t('revoke')}
                </button>
              </div>
            ))}
            {fresh && (
              <div className="flex flex-col gap-2 rounded-au-ctl border border-au-accent bg-au-accent-soft p-3">
                <p className="text-sm font-semibold text-au-accent-text">{t('freshTitle')}</p>
                <CopyBox text={fresh} label={t('copy')} />
              </div>
            )}
            {data.keys.length < 5 && (
              <div className="flex flex-wrap gap-2">
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={t('namePlaceholder')} className={cn(INPUT, 'min-w-0 flex-1')} />
                <button type="button" disabled={busy} onClick={create} className={cn(BTN, 'bg-au-accent text-white hover:opacity-90')}>
                  <KeyRound className="size-4" aria-hidden />
                  {t('create')}
                </button>
              </div>
            )}
          </section>

          {/* How to connect */}
          <section className="flex flex-col gap-3">
            <h3 className="text-sm font-bold text-au-ink">{t('connect')}</h3>
            <p className="text-sm text-au-muted">{t('connectHint')}</p>
            <p className="text-xs font-semibold text-au-muted">{t('mcpUrl')}</p>
            <CopyBox text={url} label={t('copy')} />
            <div role="tablist" aria-label={t('connect')} className="flex w-fit flex-wrap rounded-au-ctl border border-au-line p-0.5">
              {CLIENTS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="tab"
                  aria-selected={client === c}
                  onClick={() => setClient(c)}
                  className={cn('h-7 rounded-[6px] px-3 text-xs font-semibold transition-colors', client === c ? 'bg-au-accent-soft text-au-accent-text' : 'text-au-muted hover:text-au-ink')}
                >
                  {CLIENT_LABEL[c]}
                </button>
              ))}
            </div>
            <CopyBox
              text={
                client === 'code'
                  ? `claude mcp add --transport http persons ${url} --header "Authorization: Bearer ${keyShown}"`
                  : client === 'desktop'
                    ? JSON.stringify({ mcpServers: { persons: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', `Authorization: Bearer ${keyShown}`] } } }, null, 2)
                    : `curl -X POST ${origin}/staff/api/v1/tools/search -H "Authorization: Bearer ${keyShown}" -H "Content-Type: application/json" -d '{"query":"Ali"}'`
              }
              label={t('copy')}
            />
            {!fresh && <p className="text-xs text-au-muted">{t('keyPlaceholderNote')}</p>}
            <p className="flex items-start gap-2 text-xs text-au-muted">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-au-ok" aria-hidden />
              {t('safety')}
            </p>
          </section>
        </>
      )}

      {/* CEO: levels for everyone + audit */}
      {data.isCeo && (
        <>
          <section className="flex flex-col gap-3">
            <h3 className="text-sm font-bold text-au-ink">{t('staffTitle')}</h3>
            <p className="text-sm text-au-muted">{t('staffHint')}</p>
            <div className="flex flex-col divide-y divide-au-line rounded-au-ctl border border-au-line">
              {data.staff.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-au-ink">{s.name}</p>
                    <p className="text-xs text-au-muted">
                      {tRole.has(s.role) ? tRole(s.role) : s.role} · {t('keyCount', { n: s.keys })}
                      {s.lastUsed ? ` · ${t('lastUsed', { at: s.lastUsed.slice(0, 16) })}` : ''}
                    </p>
                  </div>
                  {s.role === 'ceo' ? (
                    <span className={CHIP_OK}>{t('level.edit')}</span>
                  ) : (
                    <div role="radiogroup" aria-label={s.name} className="flex rounded-au-ctl border border-au-line p-0.5">
                      {LEVELS.map((l) => (
                        <button
                          key={l}
                          type="button"
                          role="radio"
                          aria-checked={s.level === l}
                          disabled={busy}
                          onClick={() => s.level !== l && setLevel(s.id, l)}
                          className={cn(
                            'h-7 rounded-[6px] px-2.5 text-xs font-semibold transition-colors',
                            s.level === l ? 'bg-au-accent text-white' : 'text-au-muted hover:text-au-ink',
                          )}
                        >
                          {t(`level.${l}`)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
          <section className="flex flex-col gap-3">
            <h3 className="text-sm font-bold text-au-ink">{t('auditTitle')}</h3>
            {data.audit.length === 0 ? (
              <p className="text-sm text-au-muted">{t('auditEmpty')}</p>
            ) : (
              <div className="flex max-h-80 flex-col divide-y divide-au-line overflow-y-auto rounded-au-ctl border border-au-line text-xs">
                {data.audit.map((a, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                    <span className="text-au-muted tabular-nums">{a.at.slice(5, 16)}</span>
                    <span className="font-semibold text-au-ink">{a.who}</span>
                    <span className={CHIP_NEUTRAL}>{a.source === 'agenix' ? 'Agenix' : 'API'}</span>
                    <code className="text-au-ink">{a.tool}</code>
                    <span className={a.ok ? CHIP_OK : CHIP_BAD}>{a.ok ? 'OK' : (a.error ?? '—').slice(0, 40)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
      {!data.isCeo && data.level === 'off' && <p className={cn(CHIP_NEUTRAL, 'h-auto py-1')}>{t('offNote')}</p>}
    </div>
  );
}
