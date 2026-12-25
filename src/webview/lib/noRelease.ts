/** Why nothing can be approved or released while storage cannot be reached. */
export const noRelease = (trouble: string, done = 'approved or released') => `Nothing can be ${done} until storage can be reached again. ${trouble}`;
