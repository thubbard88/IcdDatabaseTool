import type { Affects, SettingHelp } from './types';

/** Explanations of settings that several protocols share. Each protocol keeps those of its own beside the setting. */

export const LOAD: readonly Affects[] = ['load', 'timing', 'checks'];
const RECORDED = 'Nothing. It is only recorded: load, timing, checks and generated code do not use it.';

/** A setting that nothing is worked out from. */
export const recorded = (text: string, changes = RECORDED): SettingHelp => ({ text, affects: [], changes });

/** The speed of a bus that sends every bit at that one speed. */
export const speedHelp = (text: string): SettingHelp => ({
  text,
  affects: LOAD,
  changes: 'Load and transmission time: at half the speed, both double. Checks compare it with the rates each connected port supports.',
});

export const limitHelp: SettingHelp = {
  text: 'The most of this bus that its messages may use.',
  affects: ['checks'],
  changes: 'Checks reports an error when the load is over it, and an error blocks a release. Without a limit the load is not judged below 100%. It does not change the load itself.',
};

export const identifierHelp: SettingHelp = {
  text: 'How long the ID at the start of every frame is: 11 or 29 bits.',
  affects: [...LOAD, 'code'],
  changes: 'Load and timing, because 29-bit frames are longer. It also sets the largest frame ID allowed. A frame with a larger one is an error, and is left out of generated code.',
};

export const samplePointHelp = recorded('How far into each bit a controller reads the wire. It has to suit the cable length and the controllers. It is not how often an LRU samples its inputs, which is set on the page of the LRU.');
export const terminationHelp = recorded('The resistors that stop reflections at the ends of the cable.');
export const duplexHelp = recorded('Whether both ends can send at the same time.', 'Nothing. It is only recorded. The load adds up the messages in both directions, even when this says full.');
