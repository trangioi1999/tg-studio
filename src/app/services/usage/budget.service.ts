import { Injectable, computed, effect, inject, signal, untracked, DestroyRef } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { fmtUsd } from '../../shared/utils/format';
import { t } from '../../i18n/translate';
import { PRICE_HISTORY, costOf } from './pricing';
import { PriceRow, UsageRow } from '../../core/protocol';
import { RunsService } from '../runs/runs.service';
import { turnStart } from '../runs/run';
import { startOfDay } from './usage-report';

export interface Budgets {
  /** USD per run; a run that goes over is stopped. */
  perTask: number | null;
  /** USD per calendar day across all runs; reaching it stops runs and blocks new ones. */
  daily: number | null;
  /** USD per calendar month across all runs; same as `daily`, over the month. */
  monthly: number | null;
}

/** Midnight of the first day of `at`'s month. */
export function startOfMonth(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

const WARN_AT = 0.8;

/**
 * Prices and budgets. Spending is only known when an agent reports usage, and many
 * report it at the end of a run, so a per-task stop can only act once numbers arrive.
 */
@Injectable({ providedIn: 'root' })
export class BudgetService {
  private readonly backend = inject(AgentBackend);
  private readonly runs = inject(RunsService);

  readonly budgets = signal<Budgets>({ perTask: null, daily: null, monthly: null });
  readonly notices = signal<string[]>([]);
  /** This month's runs from history, so spending survives an app restart. */
  private readonly monthRows = signal<UsageRow[]>([]);
  /** Turns already stopped for the budget (`run:turnAt`): each later turn of an open
   * session is checked again, and a stop that failed is retried. */
  private readonly stoppedForBudget = new Set<string>();

  /** Start of the current day; moves at midnight even when nothing is running. */
  private readonly dayStart = signal(startOfDay(Date.now()));
  /** Runs that have ended. Log lines of a running agent must not reload history. */
  private readonly endedRuns = computed(() => this.runs.runs().filter((r) => r.status !== 'running').length);

  /** Cost of each run since `since`: live runs first, history for the rest. */
  private costsSince(since: number): number[] {
    const live = new Map(this.runs.runs().filter((r) => r.startedAt >= since).map((r) => [r.id, r]));
    const out: number[] = [];
    for (const row of this.monthRows()) if (row.startedAt >= since && !live.has(row.id)) out.push(costOf(row.agent, row.usage, row.startedAt).usd ?? 0);
    for (const r of live.values()) out.push(costOf(r.agent, r.usage, r.startedAt, r.model).usd ?? 0);
    return out;
  }

  readonly todayCost = computed(() => this.costsSince(this.dayStart()).reduce((a, b) => a + b, 0));
  readonly monthCost = computed(() => this.costsSince(startOfMonth(this.dayStart())).reduce((a, b) => a + b, 0));
  /** The most a single run cost today (board SettingsBudget, "Per run"). */
  readonly topRunToday = computed(() => this.costsSince(this.dayStart()).reduce((a, b) => Math.max(a, b), 0));

  readonly monthlyLevel = computed<'none' | 'ok' | 'warn' | 'over'>(() => {
    const limit = this.budgets().monthly;
    if (limit === null) return 'none';
    const spent = this.monthCost();
    return spent >= limit ? 'over' : spent >= limit * WARN_AT ? 'warn' : 'ok';
  });

  readonly dailyLevel = computed<'none' | 'ok' | 'warn' | 'over'>(() => {
    const limit = this.budgets().daily;
    if (limit === null) return 'none';
    const spent = this.todayCost();
    return spent >= limit ? 'over' : spent >= limit * WARN_AT ? 'warn' : 'ok';
  });

  /** Why new work is refused, if it is. */
  readonly blockReason = computed(() => {
    const { daily, monthly } = this.budgets();
    if (this.dailyLevel() === 'over' && daily !== null) return t('usage.blockDaily', { spent: fmtUsd(this.todayCost()), limit: fmtUsd(daily) });
    if (this.monthlyLevel() === 'over' && monthly !== null) return t('usage.blockMonthly', { spent: fmtUsd(this.monthCost()), limit: fmtUsd(monthly) });
    return null;
  });

  constructor() {
    void this.load();
    // Refresh today's history whenever a run ends.
    effect(() => {
      this.endedRuns();
      this.dayStart();
      untracked(() => void this.loadToday());
    });
    const timer = setInterval(() => this.dayStart.set(startOfDay(Date.now())), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    effect(() => {
      const { perTask } = this.budgets();
      const over = this.dailyLevel() === 'over' || this.monthlyLevel() === 'over';
      const running = this.runs.running();
      untracked(() => {
        for (const r of running) {
          const turn = `${r.id}:${turnStart(r)}`;
          if (this.stoppedForBudget.has(turn)) continue;
          const spent = costOf(r.agent, r.usage, r.startedAt, r.model).usd;
          const taskOver = perTask !== null && spent !== null && spent >= perTask;
          if (!taskOver && !over) continue;
          this.stoppedForBudget.add(turn);
          this.runs.stop(r.id).catch(() => this.stoppedForBudget.delete(turn));
          this.notice(taskOver
            ? t('usage.stoppedTask', { name: r.prompt || r.agent, spent: fmtUsd(spent), limit: fmtUsd(perTask) })
            : this.dailyLevel() === 'over' ? t('usage.stoppedDaily', { name: r.prompt || r.agent }) : t('usage.stoppedMonthly', { name: r.prompt || r.agent }));
        }
      });
    });
  }

  async load(): Promise<void> {
    try {
      PRICE_HISTORY.set(await this.backend.listPrices());
      const raw = await this.backend.getSetting('budgets');
      if (raw) this.budgets.set(parseBudgets(raw));
    } catch (e) {
      console.warn('Could not read prices or budgets', e);
    }
    await this.loadToday();
  }

  private async loadToday(): Promise<void> {
    try {
      this.monthRows.set(await this.backend.usageReport(startOfMonth(Date.now())));
    } catch {
      /* history is optional */
    }
  }

  async saveBudgets(b: Budgets): Promise<void> {
    const clean = { perTask: positive(b.perTask), daily: positive(b.daily), monthly: positive(b.monthly) };
    await this.backend.setSetting('budgets', JSON.stringify(clean));
    this.budgets.set(clean);
  }

  /**
   * A new price applies to runs from `from` on (the board: "from today on"); earlier runs keep
   * theirs. With `backfill` it also covers runs before the first price this agent and model
   * ever had, never a priced period.
   */
  async setPrice(price: Omit<PriceRow, 'fromMs'>, backfill = false, from = Date.now()): Promise<void> {
    const first = PRICE_HISTORY().filter((p) => p.agent === price.agent && p.model === price.model).reduce((m, p) => Math.min(m, p.fromMs), Infinity);
    if (backfill && first > 0) await this.backend.addPrice({ ...price, fromMs: 0 });
    await this.backend.addPrice({ ...price, fromMs: from });
    PRICE_HISTORY.set(await this.backend.listPrices());
  }

  dismiss(i: number): void {
    this.notices.update((n) => n.filter((_, j) => j !== i));
  }

  private notice(text: string): void {
    this.notices.update((n) => [...n.slice(-4), text]);
  }
}

function positive(v: number | null): number | null {
  return v !== null && Number.isFinite(v) && v > 0 ? v : null;
}

export function parseBudgets(raw: string): Budgets {
  try {
    const v = JSON.parse(raw) as Partial<Budgets>;
    const num = (x: unknown) => positive(typeof x === 'number' ? x : null);
    return { perTask: num(v.perTask), daily: num(v.daily), monthly: num(v.monthly) };
  } catch {
    return { perTask: null, daily: null, monthly: null };
  }
}
