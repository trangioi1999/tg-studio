/** Shortcut labels for the current OS: ⌘ on macOS, Ctrl elsewhere. Handlers accept both. */
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

export const KEYS = IS_MAC
  ? { enter: '⌘↵', backspace: '⌘⌫', save: '⌘S', newChat: '⌘N', model: '⌘⇧M', quickOpen: '⌘P', search: '⌘K', sidebar: '⌘B', views: '⌘1–3', panel: '⌘J', terminal: '⌘T', log: '⌘⇧L', clearTerm: '⌘K', interrupt: '⌃C' }
  : { enter: 'Ctrl+↵', backspace: 'Ctrl+⌫', save: 'Ctrl+S', newChat: 'Ctrl+N', model: 'Ctrl+Shift+M', quickOpen: 'Ctrl+P', search: 'Ctrl+K', sidebar: 'Ctrl+B', views: 'Ctrl+1–3', panel: 'Ctrl+J', terminal: 'Ctrl+T', log: 'Ctrl+Shift+L', clearTerm: '', interrupt: 'Ctrl+C' };
