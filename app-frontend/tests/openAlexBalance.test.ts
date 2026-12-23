import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balancePercent, parseOpenAlexBalance } from '../src/lib/openAlexBalance';

test('interpreta valores reais e horário de renovação do OpenAlex', () => {
  const balance = parseOpenAlexBalance({ daily_budget_usd: 1, daily_used_usd: 0.25, daily_remaining_usd: 0.75, resets_at: '2026-12-23T15:00:00Z' });
  assert.equal(balancePercent(balance), 75);
  assert.equal(balance.resetsAt, '2026-12-23T15:00:00Z');
  assert.equal(balancePercent({ ...balance, budget: 0 }), 0);
  assert.equal(balancePercent({ ...balance, remaining: 2 }), 100);
});

test('não inventa saldo para resposta incompleta ou inválida', () => {
  for (const value of [null, {}, { daily_budget_usd: 1, daily_used_usd: 0, daily_remaining_usd: null }, { daily_budget_usd: 1, daily_used_usd: -1, daily_remaining_usd: 1 }]) {
    assert.throws(() => parseOpenAlexBalance(value));
  }
});
