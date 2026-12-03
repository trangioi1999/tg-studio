import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { BudgetService } from '../../services/usage/budget.service';
import { fmtDate, fmtTokens, fmtUsd } from '../../shared/utils/format';
import { PRICE_HISTORY, costOf, priceAt } from '../../services/usage/pricing';
import { AgentId, UsageRow } from '../../core/protocol';
import { AGENT_IDS, AGENT_META } from '../../services/agents/agent-meta';
import { RunsService } from '../../services/runs/runs.service';
import { UiService } from '../../services/app/ui.service';
import {
  DayBucket, Measure, SortKey, agentShares, changePct, dailyBuckets, filterRows, niceMax, sortRows, startOfDay, tokensOf, totalsOf, toCsv,
} from '../../services/usage/usage-report';
import { errorText } from '../../shared/utils/errors';
import { t } from '../../i18n/translate';

const PAGE = 15;

/** Usage ledger: KPIs against the previous period, a daily chart, spend per agent, plan limits and every run. */
/** What the Usage screen's parts share: the ledger of the range, filters, chart, prices and budgets. Provided by UsageScreen. */
@Injectable()
export class UsageState {
  private readonly backend = inject(AgentBackend);
  private readonly runs = inject(RunsService);
  private readonly ui = inject(UiService);
  readonly budget = inject(BudgetService);
  readonly meta = AGENT_META;
  readonly agentIds = AGENT_IDS;
  readonly ranges = [7, 30, 90];
    readonly tok = fmtTokens;
  readonly usd = fmtUsd;
  readonly tokens = tokensOf;
  readonly round = Math.round;
  readonly min = Math.min;
  /** A getter so the labels follow the language. */
  get sourceLabel() {
    return { reported: t('usage.srcReported'), estimated: t('usage.srcEstimated'), unpriced: t('usage.unpriced'), none: t('usage.srcNone') };
  }

  readonly days = signal(30);
  readonly measure = signal<Measure>('cost');
  /** Runs of the range and of the period before it, so the KPIs can compare. */
  private readonly loaded = signal<UsageRow[]>([]);
  readonly hover = signal<number | null>(null);
  readonly error = signal<string | null>(null);
  readonly saved = signal<string | null>(null);
  readonly busy = signal(false);
  /** Prices and budgets sit below the ledger, in the same Cài đặt › Sử dụng tab. */
  openPrices(): void {
    this.ui.openSettings('budget');
    setTimeout(() => document.getElementById('set-prices')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
  readonly backfill = signal(false);
  readonly draftTask = signal<string | null>(null);
  readonly draftDaily = signal<string | null>(null);
  readonly drafts = signal<Partial<Record<AgentId, { input?: string; cachedInput?: string; output?: string }>>>({});
  readonly agent = signal<AgentId | null>(null);
  readonly day = signal<number | null>(null);
  readonly query = signal('');
  readonly sort = signal<SortKey>('time');

  /** Moves at midnight, so "today" stays right on a screen left open overnight. */
  readonly today = signal(startOfDay(Date.now()));
  private readonly rangeStart = computed(() => this.dayAgo(this.days() - 1));

  readonly rows = computed(() => this.loaded().filter((r) => r.startedAt >= this.rangeStart()));
  private readonly prevRows = computed(() => {
    const from = this.dayAgo(2 * this.days() - 1);
    return this.loaded().filter((r) => r.startedAt >= from && r.startedAt < this.rangeStart());
  });

  readonly totals = computed(() => (PRICE_HISTORY(), totalsOf(this.rows())));
  readonly costChange = computed(() => {
    PRICE_HISTORY();
    const prev = totalsOf(this.prevRows()).cost;
    const pct = changePct(this.totals().cost, prev);
    return pct === null ? null : { pct, prev };
  });
  readonly cachePct = computed(() => {
    const t = this.totals();
    return t.tokens ? Math.round((t.cached / t.tokens) * 100) : 0;
  });

  readonly shares = computed(() => (PRICE_HISTORY(), agentShares(this.rows())));
  /** Tokens per agent, for the tile's thin stacked bar. */
  readonly tokenSplit = computed(() => this.shares().filter((a) => a.tokens > 0));
  /** Chart legend: each agent's total for the measure shown. */
  readonly legend = computed(() => this.shares().map((a) => ({ agent: a.agent, value: this.measure() === 'cost' ? a.cost : a.tokens })).filter((a) => a.value > 0));
  readonly unpricedBy = computed(() => {
    PRICE_HISTORY();
    const out: Partial<Record<AgentId, number>> = {};
    for (const r of this.loaded()) if (r.usage && costOf(r.agent, r.usage, r.startedAt).usd === null) out[r.agent] = (out[r.agent] ?? 0) + 1;
    return out;
  });

  readonly filtered = computed(() => {
    PRICE_HISTORY();
    return sortRows(filterRows(this.rows(), { agent: this.agent(), day: this.day(), query: this.query() }), this.sort());
  });
  readonly shown = signal(PAGE);
  readonly tableRows = computed(() => this.filtered().slice(0, this.shown()));
  /** The three most expensive runs get a highlight, once there are enough to tell apart. */
  private readonly topIds = computed(() => {
    PRICE_HISTORY();
    if (this.filtered().length <= 3) return new Set<string>();
    return new Set(sortRows(this.filtered(), 'cost').slice(0, 3).filter((r) => (costOf(r.agent, r.usage, r.startedAt).usd ?? 0) > 0).map((r) => r.id));
  });
  /** Runs still in the conversation list; deleted ones keep their cost but cannot be opened. */
  readonly openable = computed(() => new Set(this.runs.runs().map((r) => r.id)));
  readonly labelEvery = computed(() => Math.max(1, Math.ceil(this.days() / 8)));

  readonly chart = computed(() => {
    PRICE_HISTORY();
    this.today();
    const measure = this.measure();
    const agent = this.agent();
    const days = dailyBuckets(agent ? this.rows().filter((r) => r.agent === agent) : this.rows(), this.days(), measure);
    const limit = measure === 'cost' && !agent ? this.budget.budgets().daily : null;
    const peak = Math.max(0, ...days.map((d) => d.total));
    // Show the budget line only when it sits near the bars, not far above a flat chart.
    const showBudget = limit !== null && limit > 0 && peak >= limit * 0.3;
    const max = niceMax(Math.max(peak, showBudget ? limit : 0));
    const ticks = max ? [0.5, 1].map((f) => ({ value: max * f, pct: f * 100, label: measure === 'cost' ? fmtUsd(max * f) : fmtTokens(max * f) })) : [];
    return { days, max, ticks, budget: showBudget && max ? { value: limit, pct: (limit / max) * 100 } : null };
  });

  readonly chartLabel = computed(() => {
    const peak = [...this.chart().days].sort((a, b) => b.total - a.total)[0];
    const measure = this.measure() === 'cost' ? t('usage.cost') : t('usage.tokens');
    const top = peak?.total ? t('usage.chartPeak', { day: peak.label, value: this.fmt(peak.total) }) : '';
    return t('usage.chartLabel', { measure, n: this.days(), peak: top });
  });

  readonly budgetSummary = computed(() => {
    const { daily, perTask } = this.budget.budgets();
    if (daily === null && perTask === null) return t('usage.noLimit');
    return [daily !== null ? t('usage.perDayAmount', { amount: fmtUsd(daily) }) : null, perTask !== null ? t('usage.perTaskAmount', { amount: fmtUsd(perTask) }) : null].filter(Boolean).join(' · ');
  });

  constructor() {
    // Reload when the range changes and whenever a run ends.
    effect(() => {
      const days = this.days();
      this.today();
      this.runs.runs().filter((r) => r.status !== 'running').length;
      untracked(() => void this.load(days));
    });
    const timer = setInterval(() => {
      const now = startOfDay(Date.now());
      if (now !== this.today()) this.today.set(now);
    }, 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  private dayAgo(n: number): number {
    const d = new Date(this.today());
    d.setDate(d.getDate() - n);
    return d.getTime();
  }

  private loads = 0;

  private async load(days: number): Promise<void> {
    // Switching the range quickly: only the latest request may fill the screen.
    const ticket = ++this.loads;
    try {
      const since = new Date(this.today());
      since.setDate(since.getDate() - (2 * days - 1));
      const rows = await this.backend.usageReport(since.getTime());
      if (ticket !== this.loads) return;
      this.loaded.set(rows);
      this.error.set(null);
    } catch (e) {
      if (ticket !== this.loads) return;
      this.error.set(errorText(e));
    }
  }

  setDays(d: number): void {
    this.days.set(d);
    if (this.day() !== null && this.day()! < this.dayAgo(d - 1)) this.day.set(null);
  }

  toggleDay(start: number): void {
    this.day.update((d) => (d === start ? null : start));
  }

  toggleAgent(a: AgentId): void {
    this.agent.update((x) => (x === a ? null : a));
  }

  open(r: UsageRow): void {
    if (this.openable().has(r.id)) this.ui.openRun(r.id);
  }

  isTop(r: UsageRow): boolean {
    return this.topIds().has(r.id);
  }

  fmt(v: number): string {
    return this.measure() === 'cost' ? fmtUsd(v) : `${fmtTokens(v)} tok`;
  }

  pctText(p: number): string {
    const a = Math.abs(p);
    return `${a < 10 ? a.toFixed(1).replace(/\.0$/, '') : Math.round(a)}%`;
  }

  /** Today's spend as a share of the daily budget, capped for the bar. */
  budgetPct(limit: number): number {
    return Math.min(100, limit > 0 ? (this.budget.todayCost() / limit) * 100 : 0);
  }

  todayLeft(limit: number): string {
    const spent = this.budget.todayCost();
    const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
    return spent >= limit ? t('usage.over', { amount: fmtUsd(spent - limit), pct }) : t('usage.left', { amount: fmtUsd(limit - spent), pct });
  }

  dayLabel(d: DayBucket): string {
    const parts = d.segments.map((s) => `${AGENT_META[s.agent].name} ${this.fmt(s.value)}`).join(', ') || t('usage.none');
    return t('usage.dayLabel', { day: d.label, parts });
  }

  dayText(ms: number): string {
    return fmtDate(ms, { day: 'numeric', month: 'numeric' });
  }

  costRow(r: UsageRow) {
    PRICE_HISTORY();
    return costOf(r.agent, r.usage, r.startedAt);
  }

  current(agent: AgentId) {
    PRICE_HISTORY();
    const p = priceAt(agent, Date.now());
    return p && (p.input !== null || p.cachedInput !== null || p.output !== null) ? p : null;
  }

  priceText(v: number | null): string {
    return v === null ? '—' : `$${v}`;
  }

  when(ms: number): string {
    return fmtDate(ms, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  date(ms: number): string {
    return fmtDate(ms, { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  shortDate(ms: number): string {
    return fmtDate(ms, { day: '2-digit', month: '2-digit' });
  }

  draft(agent: AgentId, field: 'input' | 'cachedInput' | 'output', value: string): void {
    this.drafts.update((d) => ({ ...d, [agent]: { ...d[agent], [field]: value } }));
  }

  async savePrice(agent: AgentId): Promise<void> {
    const d = this.drafts()[agent] ?? {};
    const now = this.current(agent);
    const pick = (f: 'input' | 'cachedInput' | 'output') => {
      const raw = d[f] ?? (now?.[f] ?? '').toString();
      return raw.trim() === '' ? null : Number(raw);
    };
    await this.guard(async () => {
      await this.budget.setPrice({ agent, model: '', input: pick('input'), cachedInput: pick('cachedInput'), output: pick('output'), cacheWrite: now?.cacheWrite ?? null }, this.backfill());
      this.drafts.update(({ [agent]: _, ...rest }) => rest);
    });
  }

  async saveBudgets(): Promise<void> {
    const parse = (raw: string | null, fallback: number | null) => (raw === null ? fallback : raw.trim() === '' ? null : Number(raw));
    await this.guard(() => this.budget.saveBudgets({
      perTask: parse(this.draftTask(), this.budget.budgets().perTask),
      daily: parse(this.draftDaily(), this.budget.budgets().daily),
      monthly: this.budget.budgets().monthly,
    }));
  }

  async exportCsv(): Promise<void> {
    await this.guard(async () => {
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      this.saved.set(await this.backend.saveExport(`tg-studio-usage-${stamp}.csv`, toCsv(this.rows())));
    });
  }

  private async guard(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }}
