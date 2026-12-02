// Only the i18n foundation edits this file: every region already has its file, so tasks editing
// different regions never touch the same file.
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

/** Regions kept apart so a test can tell when two of them define the same key. */
export const viRegions = {
  common, shell, chat, conversation, code, usage, settings, board, connections, accounts, network,
  errorsWorkspace, errorsTasks, errorsSystem, errorsIntegrations,
};

/** Vietnamese is the source: its keys define `I18nKey`. */
export const vi = {
  ...common, ...shell, ...chat, ...conversation, ...code, ...usage, ...settings, ...board, ...connections, ...accounts, ...network,
  ...errorsWorkspace, ...errorsTasks, ...errorsSystem, ...errorsIntegrations,
};
