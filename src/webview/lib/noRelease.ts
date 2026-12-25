/** Why nothing can be approved or released while storage cannot be reached. */
export const noRelease = (trouble: string) => `Nothing can be approved or released until storage can be reached again. ${trouble}`;
