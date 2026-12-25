import type { Project } from '../model/types';
import { createGuide, type Origin, type Place } from './guided/session';
import { confirmInstall, installStates, newInstall, rebaseInstall, reviewInstall, STEPS, type InstallDraft, type InstallStart, type StepId } from './installLru';

/** The draft of the LRUs being installed from an interface. */

/** Address of the workflow, below Devices. No device can have a colon in its name. */
export const INSTALL_LRU = 'install:lru';

interface More {
  /** The LRU that a port is being added to, inside step 3. */
  setup: { device: string; protocol: string };
}

export const installGuide = createGuide<InstallDraft, StepId, InstallStart, More>({
  key: 'install-lru', at: { screen: 'devices', param: INSTALL_LRU }, noun: 'installation', doing: 'Installing from an interface', steps: STEPS,
  start: newInstall, idOf: (d) => d.lrus.map((l) => l.id).join(', '), nameOf: (_base, d) => d.lrus.map((l) => l.name.trim()).filter(Boolean).join(', ') || undefined,
  isIn: (live, d) => d.lrus.some((l) => live.devices.some((x) => x.uid === l.id)),
  confirm: confirmInstall, rebase: rebaseInstall,
  probe: (base, d, so) => { reviewInstall(base, d); installStates(base, d, so); },
});

/** From a button that starts the workflow. */
export const beginInstall = (p: Project, at: Place, origin: Origin, how?: InstallStart): void => installGuide.start(p, at, { origin, how });
