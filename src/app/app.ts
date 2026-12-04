import { ThemeService } from './services/app/theme.service';
import { I18nService } from './services/app/i18n.service';
import { CheckService } from './services/runs/check.service';
import { Component, DestroyRef, computed, effect, inject, untracked } from '@angular/core';
import { AgentsService } from './services/agents/agents.service';
import { AccountsService } from './services/agents/accounts.service';
import { BudgetService } from './services/usage/budget.service';
import { DiagnosticsService } from './services/app/diagnostics.service';
import { RunsService } from './services/runs/runs.service';
import { UiService } from './services/app/ui.service';
import { WorkspaceService } from './services/workspace.service';
import { AgentPanel } from './features/chat/agent-panel';
import { AgentBoard } from './features/monitor/agent-board';
import { Settings } from './features/settings/settings';
import { SidePanel } from './layout/side-panel';
import { Notices } from './layout/notices';
import { ThreadList } from './layout/thread-list';
import { TitleBar } from './layout/title-bar';
import { Splitter } from './shared/ui/splitter';
import { QuickOpen } from './features/files/quick-open';
import { AgentWindow } from './features/chat/agent-window/agent-window';
import { ConfirmDialog } from './layout/confirm-dialog';
import { LayoutService } from './services/app/layout';
import { Backdrop } from './layout/backdrop';
import { IS_MAC } from './shared/utils/keys';

import { SessionsDrawer } from './features/sessions/sessions-drawer';
import { UsageScreen } from './features/usage/usage-screen';
import { ProjectPage } from './features/project/project-page';
import { Onboarding, needsOnboarding } from './features/onboarding/onboarding';
@Component({
  selector: 'app-root',
  imports: [Backdrop, TitleBar, ThreadList, SidePanel, AgentPanel, AgentBoard, Settings, Notices, Splitter, QuickOpen, AgentWindow, ConfirmDialog, SessionsDrawer, UsageScreen, ProjectPage, Onboarding],
  templateUrl: './app.html',
})
export class App {
  protected readonly ui = inject(UiService);
  protected readonly layout = inject(LayoutService);
  protected readonly isMac = IS_MAC;
  /** The sidebar opened over the chat on a narrow window. */
  protected readonly peek = computed(() => this.ui.narrow() && this.ui.sidebarPeek());

  constructor() {
    if (needsOnboarding()) this.ui.screen.set('onboarding');
    inject(ThemeService);
    // Applies the language choice before the first render.
    inject(I18nService);
    // Detect CLIs at startup: the composer needs them whatever screen is open.
    void inject(AgentsService).refresh();
    // The chat's agent menu lists accounts before Settings is ever opened.
    void inject(AccountsService).refresh();
    // Loads prices and budgets, and enforces budgets from the start.
    inject(BudgetService);
    // Starts collecting UI errors for the diagnostics report.
    inject(DiagnosticsService);
    inject(CheckService);
    // Show the side panel once per conversation, when it has a plan, a sub-agent or changes. Closing it stays closed.
    const runs = inject(RunsService);
    const workspace = inject(WorkspaceService);
    // Plan limits: a window can reset, and another CLI session can spend, while nothing runs here.
    const timer = setInterval(() => void runs.refreshLimits(), 60_000);
    // Coming back to the app after using a CLI elsewhere: the numbers may be stale.
    const onFocus = () => void runs.refreshLimits();
    window.addEventListener('focus', onFocus);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    });
    const shown = new Set<string>();
    effect(() => {
      const run = runs.selected();
      if (!run || shown.has(run.thread)) return;
      // Board `Chat`: the Progress tab is open beside a conversation with something to follow.
      const lead = run.parent ? runs.runs().find((r) => r.id === run.parent) ?? run : run;
      const follow = lead.plan.length > 0 || runs.runs().some((r) => r.parent === lead.id)
        || (run.task && !!workspace.diffs()[run.id]?.length);
      if (!follow) return;
      shown.add(run.thread);
      untracked(() => this.ui.sideOpen.set(true));
    });
  }
}
