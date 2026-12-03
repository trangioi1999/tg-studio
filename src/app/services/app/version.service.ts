import { Injectable, computed, inject, signal } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { AppVersion, LatestVersion } from '../../core/protocol';
import { errorText } from '../../shared/utils/errors';
import { fmtDate } from '../../shared/utils/format';
import { t } from '../../i18n/translate';

/** How often a running app looks for a newer release. */
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/** Which build is running, and whether a newer release is out (git tags on GitHub). */
@Injectable({ providedIn: 'root' })
export class VersionService {
  private readonly backend = inject(AgentBackend);
  readonly current = signal<AppVersion | null>(null);
  readonly latest = signal<LatestVersion | null>(null);
  readonly checking = signal(false);
  readonly error = signal<string | null>(null);
  /** When the last check answered, for "Checked 3 h ago". */
  readonly checkedAt = signal<number | null>(null);

  /** The version only; the commit is in the tooltip, for telling two builds apart. */
  readonly label = computed(() => {
    const v = this.current();
    return v ? `v${v.version}` : '';
  });

  readonly title = computed(() => {
    const v = this.current();
    if (!v) return '';
    const built = v.builtAt ? `\n${t('shell.versionBuiltAt', { at: fmtDate(v.builtAt, { dateStyle: 'short', timeStyle: 'medium' }) })}` : '';
    const latest = this.latest();
    const status = this.checking()
      ? t('shell.versionChecking')
      : this.error()
        ? t('shell.versionCheckFailed', { error: this.error()! })
        : latest?.newer
          ? t('shell.versionNewer', { version: latest.latest })
          : latest
            ? t('shell.versionLatest', { version: latest.latest })
            : '';
    return `TG Studio v${v.version} (commit ${v.commit})${built}\n${status}\n${t('shell.versionClickToCheck')}`;
  });

  constructor() {
    void this.backend.appVersion().then((v) => this.current.set(v), () => {});
    void this.check();
    setInterval(() => void this.check(), CHECK_EVERY_MS);
  }

  async check(): Promise<void> {
    if (this.checking()) return;
    this.checking.set(true);
    try {
      this.latest.set(await this.backend.latestVersion());
      this.checkedAt.set(Date.now());
      this.error.set(null);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.checking.set(false);
    }
  }
}
