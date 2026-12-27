/** The four steps in which an interface is built (issue 307). The screens, the first page, Philosophy and the README name them as here. */
export const STEPS = { 1: 'Describe the LRU', 2: 'Install and connect', 3: 'Subscribe', 4: 'Analyse' } as const;
export type Step = keyof typeof STEPS;

/** The first action, wherever a way to begin is offered. */
export const FIRST_ACTION = 'Describe an LRU';
