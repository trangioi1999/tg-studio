import type { vi } from '../vi';
import { accounts } from './accounts';
import { board } from './board';
import { network } from './network';
import { chat } from './chat';
import { code } from './code';
import { common } from './common';
import { connections } from './connections';
import { conversation } from './conversation';
import { errorsIntegrations } from './errors-integrations';
import { errorsSystem } from './errors-system';
import { errorsTasks } from './errors-tasks';
import { errorsWorkspace } from './errors-workspace';
import { settings } from './settings';
import { shell } from './shell';
import { usage } from './usage';

export const enRegions = {
  common, shell, chat, conversation, code, usage, settings, board, connections, accounts, network,
  errorsWorkspace, errorsTasks, errorsSystem, errorsIntegrations,
};

/** A key missing here is a type error. */
export const en: Record<keyof typeof vi, string> = {
  ...common, ...shell, ...chat, ...conversation, ...code, ...usage, ...settings, ...board, ...connections, ...accounts, ...network,
  ...errorsWorkspace, ...errorsTasks, ...errorsSystem, ...errorsIntegrations,
};
