import type { AnalogChannel, Basis, Project, Realization } from '../../core/model/types';

/**
 * Choices the project has still to confirm, each in this one place so that a
 * different answer is a small change. Everything else on analog links reads
 * them from here.
 */

/** Where a channel's converter data comes from. Today it is stored whole on the channel; a definition shared by an LRU type would be merged in here. */
export const channelsOf = (_p: Project, r: Realization): AnalogChannel[] => r.channels ?? [];

/** Bases that make a worst figure a limit. A measurement shows what one unit did, so it stays an estimate. */
const LIMITS: readonly Basis[] = ['datasheet'];
export const isLimit = (basis: Basis) => LIMITS.includes(basis);

/** The total that has to be inside the accuracy for a pass. The other one is shown beside it. */
export const PASS_TOTAL: 'worst' | 'rss' = 'worst';

/** RMS noise enters the error budget at this multiple. */
export const NOISE_SIGMAS = 3;

/** The usual peak-to-peak convention for noise: the smallest change one sample shows above it. */
export const NOISE_PEAK_TO_PEAK = 6.6;
