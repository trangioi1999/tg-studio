import type { settings as vi } from '../vi/settings';

export const settings: Record<keyof typeof vi, string> = {
  'settings.title': 'Settings',
  'settings.lead': 'Every option of the app in one place.',
  'settings.sections': 'Settings sections',
  'settings.tab.general': 'General',
  'settings.tab.appearance': 'Appearance',
  'settings.tab.project': 'Project',
  'settings.tab.agents': 'Agents',
  'settings.tab.connections': 'Connections',
  'settings.tab.usage': 'Usage',
  'settings.tab.about': 'About',
  'settings.langTitle': 'Language',
  'settings.langLead': 'All text in the interface, including errors from the core. Messages sent to agents stay in Vietnamese.',
  'settings.langSystem': 'Match system',
  'settings.langVi': 'Tiếng Việt',
  'settings.langEn': 'English',
};
