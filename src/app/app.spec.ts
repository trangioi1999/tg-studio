import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { AgentBackend } from './core/backend';
import { MockBackend } from './core/mock/mock-backend';
import { AccountsService } from './services/agents/accounts.service';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [{ provide: AgentBackend, useClass: MockBackend }],
    }).compileComponents();
  });

  it('renders the shell with its view switcher', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.titlebar .tb-views [role="tab"]').length).toBe(3);
  });

  it('loads the accounts at startup, so the chat menu lists them before Settings is opened', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    expect(TestBed.inject(AccountsService).of('claude').length).toBe(3);
  });
});
