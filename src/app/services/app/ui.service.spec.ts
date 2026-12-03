import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { SIDEBAR_KEY, UiService } from './ui.service';
import { RunsService } from '../runs/runs.service';
import { WorkspaceService } from '../workspace.service';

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

  it('maps the three top-bar views onto screens; Code takes the width and leaves the chat panel as it was', () => {
    const ui = setup();
    expect(ui.view()).toBe('chat');
    ui.setView('code');
    expect([ui.screen(), ui.codeMode(), ui.panelTab(), ui.view()]).toEqual(['chat', true, 'files', 'code']);
    expect(ui.sideOpen()).toBe(false);
    ui.setView('agents');
    expect([ui.screen(), ui.view()]).toEqual(['mission', 'agents']);
    ui.setView('chat');
    expect([ui.screen(), ui.codeMode(), ui.view()]).toEqual(['chat', false, 'chat']);
    ui.setView('code');
    ui.showChat();
    expect(ui.view()).toBe('chat');
    ui.openSettings();
    expect(ui.view()).toBeNull();
  });

  it('a review opened from the Code view goes back to the chat, beside it', () => {
    const ui = setup();
    const workspace = TestBed.inject(WorkspaceService);
    ui.setView('code');
    workspace.open({ kind: 'changes', runId: 'r1' });
    expect([ui.view(), ui.sideOpen(), ui.panelTab()]).toEqual(['chat', true, 'changes']);
  });
});

describe('UiService Back / Forward', () => {
  it('walks back and forth through screens and views, and a new move drops what was ahead', () => {
    const ui = setup();
    const step = () => TestBed.tick();
    step();
    expect([ui.canBack(), ui.canForward()]).toEqual([false, false]);
    ui.setView('code'); step();
    ui.openSettings(); step();
    ui.back(); step();
    expect([ui.screen(), ui.view(), ui.canForward()]).toEqual(['chat', 'code', true]);
    ui.back(); step();
    expect([ui.view(), ui.canBack()]).toEqual(['chat', false]);
    ui.forward(); step();
    expect(ui.view()).toBe('code');
    ui.setView('agents'); step();
    expect([ui.canBack(), ui.canForward()]).toEqual([true, false]);
  });

  it('lands on a new chat when the conversation it left was deleted', () => {
    const ui = setup();
    const runs = TestBed.inject(RunsService);
    const step = () => TestBed.tick();
    runs.runs.set([{ id: 'r1' } as never]);
    runs.selectedId.set('r1'); step();
    ui.openSettings(); step();
    runs.runs.set([]);
    ui.back(); step();
    expect([ui.screen(), runs.selectedId()]).toEqual(['chat', null]);
  });
});
