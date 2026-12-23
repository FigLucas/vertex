import { useCallback, useEffect, useRef, useState } from 'react';
import { balancePercent, parseOpenAlexBalance } from '../lib/openAlexBalance';
import type { OpenAlexBalance as Balance } from '../lib/openAlexBalance';

const dollars = (value: number) => `US$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const credits = (value: number) => Math.round(value * 10000).toLocaleString('pt-BR');
const REFRESH_MS = 60_000;

export default function OpenAlexBalance({ status }: { status: 'empty' | 'loading' | 'ready' | 'error' }) {
  const [balance, setBalance] = useState<Balance | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState<Date | null>(null);
  const controller = useRef<AbortController | null>(null);
  const previousStatus = useRef(status);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    try {
      const response = await fetch('/api/openalex/server-usage', { cache: 'no-store', signal: abort.signal });
      if (!response.ok) {
        const data: unknown = await response.json().catch(() => null);
        throw new Error(data && typeof data === 'object' && 'detail' in data && typeof data.detail === 'string' ? data.detail : 'Não foi possível consultar o saldo. Tente novamente.');
      }
      const next = parseOpenAlexBalance(await response.json());
      if (abort.signal.aborted) return;
      setBalance(next); setUpdated(new Date()); setMessage('');
    } catch (error) {
      if (abort.signal.aborted) return;
      setMessage(error instanceof Error ? error.message : 'Não foi possível consultar o saldo. Tente novamente.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', onVisible); controller.current?.abort(); };
  }, [refresh]);
  useEffect(() => {
    if (previousStatus.current === 'loading' && status !== 'loading') void refresh();
    previousStatus.current = status;
  }, [status, refresh]);

  const pct = balance ? balancePercent(balance) : 0;
  return <section className="openalex-balance" aria-label="Saldo diário OpenAlex">
    <div className="openalex-balance-heading"><div><strong>Créditos OpenAlex</strong><span> · chave configurada no servidor</span></div>
      <button type="button" disabled={busy} onClick={() => void refresh()}>{busy ? 'Atualizando…' : 'Atualizar'}</button>
    </div>
    {balance && <div className="openalex-balance-data">
      <div className="openalex-balance-values"><strong>{credits(balance.remaining)} créditos restantes</strong><span>{dollars(balance.remaining)} de {dollars(balance.budget)}</span></div>
      <progress max={100} value={pct} aria-label="Saldo diário restante no OpenAlex" aria-valuetext={`${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% restante`} />
      <div className="openalex-balance-meta"><span>{pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% restante · {dollars(balance.used)} usados</span>{balance.resetsAt && <span>Renova em {new Date(balance.resetsAt).toLocaleString('pt-BR')}</span>}</div>
      <div className="openalex-balance-meta"><span>{updated && `Consultado às ${updated.toLocaleTimeString('pt-BR')}`} · orçamento diário, sem saldo pré-pago</span></div>
    </div>}
    {!balance && busy && <p role="status">Consultando saldo no OpenAlex…</p>}
    {message && <p className="openalex-balance-error" role="alert">{message}{balance && ' Os dados exibidos são da última consulta bem-sucedida.'}</p>}
  </section>;
}
