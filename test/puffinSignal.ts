import type { Project, Signal } from '../src/webview/model/types';

/** The signal of that name that is in use. */
export const signalNamed = (p: Project, name: string): Signal => {
  const s = p.signals.find((x) => x.name === name && !x.retiredBy);
  if (!s) throw new Error(`There is no ${name}.`);
  return s;
};
