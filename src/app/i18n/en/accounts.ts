import type { accounts as vi } from '../vi/accounts';

export const accounts: Record<keyof typeof vi, string> = {
  'accounts.default': 'Default',
  'accounts.pasteInvalid': 'Could not read the JSON at line {line}.',
};
