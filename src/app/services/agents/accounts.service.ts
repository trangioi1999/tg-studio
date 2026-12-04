import { Injectable, inject, signal, computed } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { Account, AccountInfo, AccountsState, AgentId, LimitWindow } from '../../core/protocol';
import { t } from '../../i18n/translate';

/** The agent's own configuration (`~/.claude`, `~/.codex`): no folder, no variables. */
export const DEFAULT_ACCOUNT = 'default';

/** The agents that can have several accounts in this version. */
export const ACCOUNT_AGENTS: AgentId[] = ['claude', 'codex'];

/** How the core names the default account of an agent in `account_info`/`account_usage`. */
export const accountKey = (agent: AgentId, id: string) => (id === DEFAULT_ACCOUNT ? `default:${agent}` : id);

/**
 * Several accounts per agent (Cài đặt › Tài khoản). The core keeps the list and the
 * active one; secrets never reach this service except through `reveal`.
 */
@Injectable({ providedIn: 'root' })
export class AccountsService {
  private readonly backend = inject(AgentBackend);
  readonly state = signal<AccountsState>({ accounts: [], active: {} });
  /** Who is signed in, by account id (the default one by `default:<agent>`). */
  readonly info = signal<Record<string, AccountInfo>>({});
  readonly usage = signal<Record<string, LimitWindow[] | null>>({});
  /** The list came from the core at least once; until then `active` is only a guess. */
  readonly loaded = signal(false);
  private loading: Promise<void> | null = null;

  refresh(): Promise<void> {
    const loading = (async () => {
      try {
        this.state.set(await this.backend.listAccounts());
        this.loaded.set(true);
      } catch { /* Keeps the last list. */ }
    })();
    this.loading = loading;
    void loading.finally(() => { if (this.loading === loading) this.loading = null; });
    return loading;
  }

  /** Resolves once the list is known (or failed to load), loading it if nobody has. */
  ready(): Promise<void> {
    if (this.loaded()) return Promise.resolve();
    return this.loading ?? this.refresh();
  }

  /** A run's account that is no longer in the list (only known once the list has loaded). */
  deleted(agent: AgentId, id: string | null | undefined): boolean {
    return !!id && id !== DEFAULT_ACCOUNT && this.loaded() && !this.state().accounts.some((a) => a.id === id && a.agent === agent);
  }

  private defaultOf(agent: AgentId): Account {
    return { id: DEFAULT_ACCOUNT, agent, name: t('accounts.default'), kind: 'subscription', items: [], viaGateway: null, createdAt: 0 };
  }

  /** The agent's accounts, the default one first. */
  of(agent: AgentId): Account[] {
    return [this.defaultOf(agent), ...this.state().accounts.filter((a) => a.agent === agent)];
  }

  active(agent: AgentId): string {
    const id = this.state().active[agent];
    return id && this.state().accounts.some((a) => a.id === id) ? id : DEFAULT_ACCOUNT;
  }

  /** The account new sessions of this agent run as; null: the default one. */
  current(agent: AgentId): Account | null {
    return this.state().accounts.find((a) => a.id === this.active(agent)) ?? null;
  }

  label(agent: AgentId, id: string | null | undefined): string {
    if (this.deleted(agent, id)) return t('accounts.deleted');
    return this.state().accounts.find((a) => a.id === id && a.agent === agent)?.name ?? t('accounts.default');
  }

  /** The gateway Claude goes through (on top of its account), when it still exists. */
  readonly gateway = computed(() => {
    const id = this.state().gateway ?? null;
    return id && this.state().accounts.some((a) => a.id === id && a.kind === 'gateway') ? id : null;
  });

  async useGateway(id: string | null): Promise<void> {
    this.state.set(await this.backend.setGatewayRoute(id));
  }

  async use(agent: AgentId, id: string): Promise<void> {
    this.state.set(await this.backend.setActiveAccount(agent, id));
    this.loaded.set(true);
  }

  async save(account: Account, secrets: Record<string, string>): Promise<Account> {
    const saved = await this.backend.saveAccount(account, secrets);
    await this.refresh();
    return saved;
  }

  async remove(id: string): Promise<void> {
    await this.backend.deleteAccount(id);
    await this.refresh();
  }

  /** Signs the CLI of one plan login out, then reads its status again. */
  async signOut(agent: AgentId, id: string): Promise<void> {
    await this.backend.signOut(accountKey(agent, id));
    this.usage.update((all) => ({ ...all, [accountKey(agent, id)]: null }));
    await this.refreshInfo(agent, id);
  }

  async refreshInfo(agent: AgentId, id: string): Promise<void> {
    const key = accountKey(agent, id);
    try {
      const info = await this.backend.accountInfo(key);
      this.info.update((all) => ({ ...all, [id === DEFAULT_ACCOUNT ? key : id]: info }));
    } catch { /* The row shows no email. */ }
  }

  async refreshUsage(agent: AgentId, id: string): Promise<void> {
    const key = accountKey(agent, id);
    try {
      const windows = await this.backend.accountUsage(key);
      this.usage.update((all) => ({ ...all, [key]: windows }));
    } catch { /* The row shows no meter. */ }
  }

  reveal(id: string, key: string): Promise<string> {
    return this.backend.revealAccountSecret(id, key);
  }
}
