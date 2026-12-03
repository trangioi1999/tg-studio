import { PriceRow } from '../../core/protocol';
import { PRICE_HISTORY, estimateCost, priceAt } from './pricing';

const row = (model: string, fromMs: number, input: number): PriceRow => ({ agent: 'codex', model, fromMs, input, cachedInput: 0, output: 0, cacheWrite: null });

describe('pricing per model', () => {
  afterEach(() => PRICE_HISTORY.set([]));

  it('uses a model\'s own row when it has one and the agent row otherwise', () => {
    PRICE_HISTORY.set([row('', 0, 1), row('gpt-5-codex', 100, 4), row('gpt-5-codex', 300, 8)]);
    expect(priceAt('codex', 200, 'GPT-5-Codex')?.input).toBe(4);
    expect(priceAt('codex', 400, 'gpt-5-codex')?.input).toBe(8);
    expect(priceAt('codex', 50, 'gpt-5-codex')?.input).toBe(1);
    expect(priceAt('codex', 400, 'o4-mini')?.input).toBe(1);
    expect(priceAt('codex', 400)?.input).toBe(1);
    const usage = { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0, costUsd: null, cumulative: true, source: 'tokens' as const };
    expect(estimateCost('codex', usage, 400, 'gpt-5-codex')).toBe(8);
  });
});
