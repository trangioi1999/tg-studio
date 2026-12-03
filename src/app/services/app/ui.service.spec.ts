import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { SIDEBAR_KEY, UiService } from './ui.service';

function setup(): UiService {
  TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useClass: MockBackend }] });
  return TestBed.inject(UiService);
}

describe('UiService sidebar', () => {
  afterEach(() => localStorage.removeItem(SIDEBAR_KEY));

  it('folds and unfolds on a wide window, and remembers the choice', () => {
    localStorage.removeItem(SIDEBAR_KEY);
    const ui = setup();
    ui.narrow.set(false);
    expect(ui.sidebarCollapsed()).toBe(false);
    ui.toggleSidebar();
    expect(ui.sidebarCollapsed()).toBe(true);
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe('closed');
  });

  it('folds on its own on a narrow window; ⌘B opens it over the chat without changing the saved choice', () => {
    localStorage.removeItem(SIDEBAR_KEY);
    const ui = setup();
    ui.narrow.set(true);
    expect(ui.sidebarCollapsed()).toBe(true);
    ui.toggleSidebar();
    expect(ui.sidebarCollapsed()).toBe(false);
    expect(ui.sidebarPeek()).toBe(true);
    expect(localStorage.getItem(SIDEBAR_KEY)).toBeNull();
    ui.closePeek();
    expect(ui.sidebarCollapsed()).toBe(true);
  });

  it('opens Cài đặt on the asked tab', () => {
    const ui = setup();
    ui.openSettings('budget');
    expect(ui.screen()).toBe('settings');
    expect(ui.settingsTab()).toBe('budget');
    ui.openSettings();
    expect(ui.settingsTab()).toBe('agents');
  });

  it('opens a project page for the asked folder', () => {
    const ui = setup();
    ui.openProject('/repo');
    expect(ui.screen()).toBe('project');
    expect(ui.projectRoot()).toBe('/repo');
    expect(ui.view()).toBeNull();
  });

  it('folds the file tree in a narrow code panel unless the user asks for it', () => {
    const ui = setup();
    expect(ui.filesShown()).toBe(true);
    ui.sideCompact.set(true);
    expect(ui.filesShown()).toBe(false);
    ui.filesOpen.set(true);
    expect(ui.filesShown()).toBe(true);
  });

  it('maps the three top-bar views onto screens and the side panel', () => {
    const ui = setup();
    expect(ui.view()).toBe('chat');
    ui.setView('code');
    expect([ui.screen(), ui.sideOpen(), ui.panelTab(), ui.view()]).toEqual(['chat', true, 'files', 'code']);
    ui.setView('agents');
    expect([ui.screen(), ui.view()]).toEqual(['mission', 'agents']);
    ui.setView('chat');
    expect([ui.screen(), ui.sideOpen(), ui.view()]).toEqual(['chat', false, 'chat']);
    ui.panelTab.set('changes'); ui.sideOpen.set(true);
    ui.setView('chat');
    expect(ui.sideOpen()).toBe(true);
    ui.openSettings();
    expect(ui.view()).toBeNull();
  });
});
