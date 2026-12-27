import { keptDesign } from '../../core/stored/records';
import type { Project } from '../../core/model/types';
import { createGuide, type Origin, type Place } from './guided/session';
import { confirmUpgrade, isUpgraded, mendUpgrade, newUpgrade, rebaseUpgrade, reviewUpgrade, STEPS, upgradeStates, type StepId, type UpgradeDraft, type UpgradeStart } from './upgradeLrus';

/** Address of the workflow, below Messages. No message ID has a colon in it. */
export const UPGRADE_LRUS = 'upgrade:lrus';

export const upgradeGuide = createGuide<UpgradeDraft, StepId, UpgradeStart>({
  key: 'upgrade-lrus', at: { screen: 'messages', param: UPGRADE_LRUS }, noun: 'upgrade', doing: 'Upgrading LRUs', steps: STEPS,
  start: newUpgrade, idOf: (d) => d.definition, nameOf: (base, d) => keptDesign(base).definitions.find((x) => x.id === d.definition)?.revisions.at(-1)?.name,
  isIn: isUpgraded, confirm: confirmUpgrade, rebase: rebaseUpgrade, mend: mendUpgrade,
  probe: (base, d, so) => { reviewUpgrade(base, d); upgradeStates(base, d, so); },
});

/** From a button that starts the workflow. */
export const beginUpgrade = (p: Project, at: Place, origin: Origin, how?: UpgradeStart): void => upgradeGuide.start(p, at, { origin, how });
