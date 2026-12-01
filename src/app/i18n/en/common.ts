import type { common as vi } from '../vi/common';

export const common: Record<keyof typeof vi, string> = {
  'common.save': 'Save',
  'common.saved': 'Saved',
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.delete': 'Delete',
  'common.retry': 'Retry',
  'common.loading': 'Loading…',
  'common.copy': 'Copy',
  'common.copied': 'Copied',
  'common.open': 'Open',
  'common.stop': 'Stop',
  'common.search': 'Search',
  'common.refresh': 'Refresh',
  'common.yes': 'Yes',
  'common.no': 'No',
  'common.files': '{n, plural, one {# file} other {# files}}',
  'common.adapterLog': 'Adapter log:',
  'common.claudeExeHint': 'The Claude adapter cannot find claude.exe. Install Claude Code (https://claude.ai/install.ps1 or npm i -g @anthropic-ai/claude-code), run `claude` once to sign in, then reopen TG Studio.',
};
