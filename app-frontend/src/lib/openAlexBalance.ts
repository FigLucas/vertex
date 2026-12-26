export type OpenAlexBalance = { budget: number; used: number; remaining: number; resetsAt: string | null };

export function parseOpenAlexBalance(data: unknown): OpenAlexBalance {
  if (!data || typeof data !== 'object') throw new Error('OpenAlex did not report the daily balance.');
  const value = data as Record<string, unknown>;
  const amount = (name: string) => {
    const n = value[name];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw new Error('OpenAlex did not report a valid daily balance.');
    return n;
  };
  const reset = value.resets_at;
  return { budget: amount('daily_budget_usd'), used: amount('daily_used_usd'), remaining: amount('daily_remaining_usd'),
    resetsAt: typeof reset === 'string' && Number.isFinite(Date.parse(reset)) ? reset : null };
}

export function balancePercent(balance: OpenAlexBalance): number {
  return balance.budget > 0 ? Math.min(100, Math.max(0, balance.remaining / balance.budget * 100)) : 0;
}
