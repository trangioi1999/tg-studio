import { Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { AgentId, PriceRow } from '../../core/protocol';
import { I18nKey, t } from '../../i18n/translate';
import { AGENT_META } from '../../services/agents/agent-meta';
import { BudgetService, Budgets, startOfMonth } from '../../services/usage/budget.service';
import { PRICE_HISTORY } from '../../services/usage/pricing';
import { startOfDay } from '../../services/usage/usage-report';
import { limitLevel } from '../../services/usage/limits';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { errorText } from '../../shared/utils/errors';
import { fmtDate, fmtUsd } from '../../shared/utils/format';

const AGENTS: AgentId[] = ['claude', 'codex', 'gemini', 'kiro'];
type Field = 'input' | 'output' | 'cachedInput' | 'cacheWrite';
const FIELDS: Field[] = ['input', 'output', 'cachedInput', 'cacheWrite'];
const FIELD_LABEL: Record<Field, I18nKey> = { input: 'budget.input', output: 'budget.output', cachedInput: 'budget.cacheRead', cacheWrite: 'budget.cacheWrite' };
type BudgetKey = keyof Budgets;

interface Draft { agent: AgentId; model: string; input: string; output: string; cachedInput: string; cacheWrite: string; isNew: boolean }

/** Cài đặt › Ngân sách và giá (board `SettingsBudget`): three budget cards, prices per model. */
@Component({
  selector: 'tg-price-settings',
  imports: [AgentAvatar, NgTemplateOutlet],
  template: `
    <div class="bu-cards">
      @for (b of cards(); track b.key) {
        <div class="bu-card">
          <span class="st-lbl">{{ t(b.label) }}</span>
          <div class="bu-amount">
            <b class="mono">{{ usd(b.used) }}</b>
            @if (editing() === b.key) {
              <label class="bu-cap-edit"><span>{{ t('budget.of') }} $</span>
                <input class="st-input mono" type="number" min="0" step="0.5" [value]="b.cap ?? ''" [attr.aria-label]="t(b.label)"
                  (keydown.enter)="saveCap(b.key, $any($event.target).value)" (keydown.escape)="editing.set(null)" (blur)="saveCap(b.key, $any($event.target).value)" />
              </label>
            } @else {
              <button type="button" class="bu-cap" [title]="t('budget.editCap')" (click)="editing.set(b.key)">{{ b.cap === null ? t('budget.noCap') : t('budget.ofCap', { cap: usd(b.cap) }) }}</button>
            }
          </div>
          <div class="bu-bar"><span [style.width.%]="b.pct" [attr.data-level]="b.level"></span></div>
          <span class="bu-desc">{{ b.desc }}</span>
        </div>
      }
    </div>

    <div class="bu-prices">
      <div class="bu-head">
        <b>{{ t('budget.pricesTitle') }}</b>
        <span>{{ t('budget.pricesLead') }}</span>
        <button type="button" class="btn" (click)="add()">{{ t('budget.addModel') }}</button>
      </div>
      <div class="bu-row st-lbl bu-cols"><span>{{ t('budget.model') }}</span><span>Input</span><span>Output</span><span>{{ t('budget.cacheRead') }}</span><span>{{ t('budget.cacheWrite') }}</span><span>{{ t('budget.since') }}</span></div>
      @for (p of rows(); track p.agent + ':' + p.model) {
        @if (isEditing(p)) {
          <ng-container *ngTemplateOutlet="form" />
        } @else {
          <button type="button" class="bu-row bu-price" [title]="t('budget.editPrice')" (click)="edit(p)">
            <span class="bu-model"><tg-agent-avatar [agent]="p.agent" [size]="16" />{{ p.model || t('budget.anyModel', { agent: meta[p.agent].name }) }}</span>
            @for (f of fields; track f) { <span class="mono">{{ price(p[f]) }}</span> }
            <span class="mono bu-since">{{ date(p.fromMs) }}</span>
          </button>
        }
      } @empty {
        @if (!draft()) { <p class="bu-empty">{{ t('budget.noPrices') }}</p> }
      }
      @if (draft()?.isNew) { <ng-container *ngTemplateOutlet="form" /> }
      @if (error(); as e) { <p class="ac-error bu-error" role="alert">{{ e }}</p> }
    </div>

    <ng-template #form>
      @if (draft(); as d) {
        <div class="bu-row bu-form">
          <span class="bu-model">
            @if (d.isNew) {
              <select class="st-input" [value]="d.agent" [attr.aria-label]="t('budget.agent')" (change)="patch({ agent: $any($event.target).value })">
                @for (a of agents; track a) { <option [value]="a" [selected]="d.agent === a">{{ meta[a].name }}</option> }
              </select>
              <input class="st-input mono" [value]="d.model" [placeholder]="t('budget.modelPlaceholder')" [attr.aria-label]="t('budget.model')" (input)="patch({ model: $any($event.target).value })" />
            } @else {
              <tg-agent-avatar [agent]="d.agent" [size]="16" />{{ d.model || t('budget.anyModel', { agent: meta[d.agent].name }) }}
            }
          </span>
          @for (f of fields; track f) {
            <input class="st-input mono" type="number" min="0" step="0.01" [value]="d[f]" [attr.aria-label]="t(fieldLabel[f])" (input)="setField(f, $any($event.target).value)" />
          }
          <span class="bu-form-actions">
            <button type="button" class="btn" (click)="draft.set(null)">{{ t('common.cancel') }}</button>
            <button type="button" class="btn primary" [disabled]="busy()" (click)="save()">{{ t('common.save') }}</button>
          </span>
        </div>
      }
    </ng-template>
  `,
})
export class PriceSettings {
  protected readonly t = t;
  protected readonly meta = AGENT_META;
  protected readonly agents = AGENTS;
  protected readonly fields = FIELDS;
  protected readonly fieldLabel = FIELD_LABEL;
  private readonly budget = inject(BudgetService);
  protected readonly editing = signal<BudgetKey | null>(null);
  protected readonly draft = signal<Draft | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly cards = computed(() => {
    const b = this.budget.budgets();
    const nextMonth = new Date(startOfMonth(Date.now()));
    nextMonth.setMonth(nextMonth.getMonth() + 1);
    const card = (key: BudgetKey, label: I18nKey, used: number, desc: string) => {
      const cap = b[key];
      const pct = cap ? Math.min(100, Math.round((used / cap) * 100)) : 0;
      return { key, label, used, cap, pct, level: limitLevel({ status: null, utilization: pct / 100 }), desc };
    };
    return [
      card('daily', 'budget.daily', this.budget.todayCost(), t('budget.dailyDesc')),
      card('monthly', 'budget.monthly', this.budget.monthCost(), t('budget.monthlyDesc', { date: fmtDate(nextMonth.getTime(), { month: 'short', day: 'numeric' }) })),
      card('perTask', 'budget.perRun', this.budget.topRunToday(), t('budget.perRunDesc')),
    ];
  });

  /** The price in force now for each agent and model; a row cleared to all null is gone. */
  protected readonly rows = computed(() => {
    const latest = new Map<string, PriceRow>();
    const now = Date.now();
    for (const p of PRICE_HISTORY()) {
      const key = `${p.agent}:${p.model}`;
      if (p.fromMs <= now && (!latest.get(key) || latest.get(key)!.fromMs <= p.fromMs)) latest.set(key, p);
    }
    return [...latest.values()]
      .filter((p) => p.input !== null || p.output !== null || p.cachedInput !== null || p.cacheWrite !== null)
      .sort((a, b) => AGENTS.indexOf(a.agent) - AGENTS.indexOf(b.agent) || a.model.localeCompare(b.model));
  });

  protected usd(v: number): string { return fmtUsd(v); }
  protected price(v: number | null): string { return v === null ? '—' : `$${v.toFixed(Number.isInteger(Math.round(v * 1e6) / 1e4) ? 2 : 3)}`; }
  protected date(ms: number): string { return ms <= 0 ? '—' : fmtDate(ms, { month: 'short', day: 'numeric', year: 'numeric' }); }
  protected isEditing(p: PriceRow): boolean { const d = this.draft(); return !!d && !d.isNew && d.agent === p.agent && d.model === p.model; }

  protected async saveCap(key: BudgetKey, raw: string): Promise<void> {
    if (this.editing() !== key) return;
    this.editing.set(null);
    const v = raw.trim() === '' ? null : Number(raw);
    if (v !== null && !Number.isFinite(v)) return;
    try { await this.budget.saveBudgets({ ...this.budget.budgets(), [key]: v }); } catch (e) { this.error.set(errorText(e)); }
  }

  protected add(): void {
    this.error.set(null);
    this.draft.set({ agent: 'claude', model: '', input: '', output: '', cachedInput: '', cacheWrite: '', isNew: true });
  }

  protected edit(p: PriceRow): void {
    const s = (v: number | null) => (v === null ? '' : String(v));
    this.error.set(null);
    this.draft.set({ agent: p.agent, model: p.model, input: s(p.input), output: s(p.output), cachedInput: s(p.cachedInput), cacheWrite: s(p.cacheWrite), isNew: false });
  }

  protected setField(f: Field, value: string): void {
    this.patch({ [f]: value });
  }

  protected patch(change: Partial<Draft>): void {
    this.draft.update((d) => (d ? { ...d, ...change } : d));
  }

  /** Applies to runs from the start of today on, as the board says. */
  async save(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    const n = (v: string) => (v.trim() === '' ? null : Number(v));
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.budget.setPrice({ agent: d.agent, model: d.model.trim(), input: n(d.input), output: n(d.output), cachedInput: n(d.cachedInput), cacheWrite: n(d.cacheWrite) }, false, startOfDay(Date.now()));
      this.draft.set(null);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
