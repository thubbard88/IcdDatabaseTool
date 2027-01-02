import type { ScreenId, Place } from '../../core/places';

/** The how-to pages in docs/help, which ship in the package. The extension opens no other file for a page or a walkthrough. */
export const HELP_PAGES = ['start.md', 'describe-an-lru.md', 'install-and-connect.md', 'subscribe.md', 'software-endpoints.md', 'software-blocks.md', 'draw-blocks.md', 'block-rates.md', 'block-code.md', 'state-machine.md', 'logic-block.md', 'block-tests.md', 'block-conflicts.md', 'check.md', 'commit-and-release.md', 'upgrade.md'] as const;
export type HelpPage = (typeof HELP_PAGES)[number];
export const isHelpPage = (name: unknown): name is HelpPage => HELP_PAGES.includes(name as HelpPage);

/** What the link to a page says. */
export const HOW_TO: Record<HelpPage, string> = {
  'start.md': 'How to get started, step by step',
  'describe-an-lru.md': 'How to describe an LRU, step by step',
  'install-and-connect.md': 'How to install and connect an LRU, step by step',
  'subscribe.md': 'How to subscribe to signals, step by step',
  'software-endpoints.md': 'How to name software variables, step by step',
  'software-blocks.md': 'What a block is, and who owns what',
  'draw-blocks.md': 'How to draw blocks and lines, step by step',
  'block-rates.md': 'How rates and order work, step by step',
  'block-code.md': 'How to generate the code, step by step',
  'state-machine.md': 'How a chart works, step by step',
  'logic-block.md': 'How a logic block works, step by step',
  'block-tests.md': 'How to use requirements and tests, step by step',
  'block-conflicts.md': 'How to settle what two people changed in the blocks, step by step',
  'check.md': 'How to check timing and errors, step by step',
  'commit-and-release.md': 'How to commit and release, step by step',
  'upgrade.md': 'How to upgrade an LRU, step by step',
};

/** The page of each screen, for the link beside its introduction. */
export const PAGE_OF: Record<ScreenId, HelpPage> = {
  philosophy: 'start.md',
  descriptions: 'describe-an-lru.md', signals: 'describe-an-lru.md', messages: 'describe-an-lru.md',
  devices: 'install-and-connect.md', buses: 'install-and-connect.md', connectors: 'install-and-connect.md', discretes: 'install-and-connect.md', analog: 'install-and-connect.md', topology: 'install-and-connect.md',
  routing: 'subscribe.md',
  endpoints: 'software-endpoints.md', software: 'software-endpoints.md', code: 'software-endpoints.md', blocks: 'software-blocks.md',
  endtoend: 'check.md', health: 'check.md', checks: 'check.md', timing: 'check.md', requirements: 'check.md',
  changes: 'commit-and-release.md', baselines: 'commit-and-release.md',
};

/** The page for the place: some parts of a screen have a page of their own. */
export function pageOf({ screen, target }: Place, lru?: string): HelpPage {
  // The page of one installed LRU, at what it receives.
  if (screen === 'devices' && lru && target?.show === 'receives') return 'subscribe.md';
  // The revisions of a description, which an address that names an interface opens too.
  if (screen === 'descriptions' && (target?.tab ? target.tab === 'revisions' : !!target?.interface || target?.show === 'interfaces')) return 'upgrade.md';
  return PAGE_OF[screen];
}
