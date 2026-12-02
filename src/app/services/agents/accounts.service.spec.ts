import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { AccountsService, DEFAULT_ACCOUNT } from './accounts.service';

describe('AccountsService', () => {
  let backend: MockBackend;
  let service: AccountsService;
  beforeEach(async () => {
    backend = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
    service = TestBed.inject(AccountsService);
    await service.refresh();
  });
  afterEach(() => TestBed.resetTestingModule());

  it('lists the default account first for each agent', () => {
    const claude = service.of('claude');
    expect(claude[0].id).toBe(DEFAULT_ACCOUNT);
    expect(claude.map((a) => a.name).slice(1)).toEqual(['Công việc', 'tg-gateway']);
    expect(service.of('kiro').map((a) => a.id)).toEqual([DEFAULT_ACCOUNT]);
  });

  it('switches the active account through the core', async () => {
    expect(service.active('claude')).toBe('c0ffee00c0ffee00c0ffee00c0ffee01');
    const spy = vi.spyOn(backend, 'setActiveAccount');
    await service.use('claude', 'c0ffee00c0ffee00c0ffee00c0ffee02');
    expect(spy).toHaveBeenCalledWith('claude', 'c0ffee00c0ffee00c0ffee00c0ffee02');
    expect(service.active('claude')).toBe('c0ffee00c0ffee00c0ffee00c0ffee02');
    expect(service.current('claude')?.kind).toBe('gateway');
  });

  it('falls back to default when the active account is removed', async () => {
    await service.remove('c0ffee00c0ffee00c0ffee00c0ffee01');
    expect(service.active('claude')).toBe(DEFAULT_ACCOUNT);
    expect(service.of('claude').some((a) => a.id === 'c0ffee00c0ffee00c0ffee00c0ffee01')).toBe(false);
  });

  it('labels accounts, the default one included', () => {
    expect(service.label('claude', DEFAULT_ACCOUNT)).toBe('Mặc định');
    expect(service.label('claude', 'c0ffee00c0ffee00c0ffee00c0ffee01')).toBe('Công việc');
    expect(service.label('claude', 'gone')).toBe('Tài khoản đã xoá');
    expect(service.label('claude', null)).toBe('Mặc định');
  });

  it('names no account deleted before the list has loaded', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }] });
    const fresh = TestBed.inject(AccountsService);
    expect(fresh.loaded()).toBe(false);
    expect(fresh.deleted('claude', 'gone')).toBe(false);
    expect(fresh.label('claude', 'gone')).toBe('Mặc định');
  });

  it('waits for a load already under way', async () => {
    TestBed.resetTestingModule();
    const other = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: other }] });
    const fresh = TestBed.inject(AccountsService);
    const spy = vi.spyOn(other, 'listAccounts');
    void fresh.refresh();
    await fresh.ready();
    expect(fresh.loaded()).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    await fresh.ready();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('loads the info of an account once', async () => {
    const spy = vi.spyOn(backend, 'accountInfo');
    await service.refreshInfo('claude', 'c0ffee00c0ffee00c0ffee00c0ffee01');
    expect(spy).toHaveBeenCalledWith('c0ffee00c0ffee00c0ffee00c0ffee01');
    await service.refreshInfo('claude', DEFAULT_ACCOUNT);
    expect(spy).toHaveBeenLastCalledWith('default:claude');
    expect(service.info()['c0ffee00c0ffee00c0ffee00c0ffee01']?.email).toBe('an.nguyen@congty.vn');
  });
});
