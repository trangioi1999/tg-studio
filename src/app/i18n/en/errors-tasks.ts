import type { errorsTasks as vi } from '../vi/errors-tasks';

export const errorsTasks: Record<keyof typeof vi, string> = {
  'err.task.sessionClosed': 'This session has closed.',
  'err.task.throwawayReadonly': '{agent} answers Ask only in a throwaway draft that is deleted when the session ends, so this session cannot edit code. Open a new session.',
  'err.task.deletedCleanupFailed': 'The conversation was deleted, but its drafts could not be cleaned up: {detail}',
};
