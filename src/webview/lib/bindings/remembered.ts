/**
 * The configurations that were chosen, the latest first, kept by the editor across a restart, as the panel is (lib/panel.ts).
 * No part of a project. IDs are drawn at random, so one list serves all projects.
 */
const KEY = 'icd.configuration';
const KEPT = 20;

function read(): string[] {
  try {
    const was: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(was) ? was.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export const rememberedConfiguration = (there: string[]): string | undefined => read().find((id) => there.includes(id));

/** An empty `id` is "None chosen": those of this project are forgotten. */
export function rememberConfiguration(id: string, there: string[]): void {
  const others = read().filter((x) => (id ? x !== id : !there.includes(x)));
  try {
    localStorage.setItem(KEY, JSON.stringify((id ? [id, ...others] : others).slice(0, KEPT)));
  } catch {
    // Without storage it is remembered for as long as the workbench is open.
  }
}
