import type { ScreenId } from './checks';

/** The how-to pages in docs/help, which ship in the package. The extension opens no other file for a page or a walkthrough. */
export const HELP_PAGES = ['start.md', 'describe-an-lru.md', 'install-and-connect.md', 'subscribe.md', 'software-endpoints.md', 'check.md', 'commit-and-release.md', 'upgrade.md'] as const;
export type HelpPage = (typeof HELP_PAGES)[number];
export const isHelpPage = (name: unknown): name is HelpPage => HELP_PAGES.includes(name as HelpPage);

/** What the link to a page says. */
export const HOW_TO: Record<HelpPage, string> = {
  'start.md': 'How to get started, step by step',
  'describe-an-lru.md': 'How to describe an LRU, step by step',
  'install-and-connect.md': 'How to install and connect an LRU, step by step',
  'subscribe.md': 'How to add receivers, step by step',
  'software-endpoints.md': 'How to name software variables, step by step',
  'check.md': 'How to check timing and errors, step by step',
  'commit-and-release.md': 'How to commit and release, step by step',
  'upgrade.md': 'How to upgrade an LRU, step by step',
};

/** The page that "More about this screen" of each screen leads to. */
export const PAGE_OF: Record<ScreenId, HelpPage> = {
  philosophy: 'start.md',
  descriptions: 'describe-an-lru.md', signals: 'describe-an-lru.md', messages: 'describe-an-lru.md',
  devices: 'install-and-connect.md', buses: 'install-and-connect.md', connectors: 'install-and-connect.md', discretes: 'install-and-connect.md', analog: 'install-and-connect.md', topology: 'install-and-connect.md',
  routing: 'subscribe.md',
  endpoints: 'software-endpoints.md', software: 'software-endpoints.md', code: 'software-endpoints.md',
  endtoend: 'check.md', health: 'check.md', checks: 'check.md', timing: 'check.md', requirements: 'check.md',
  changes: 'commit-and-release.md', baselines: 'commit-and-release.md',
};
