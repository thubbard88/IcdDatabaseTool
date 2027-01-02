/**
 * What the owner has not decided yet (#448), in one place. Each answer is built and tested, so that a decision changes
 * only CHOICES. The generated C++ (#449) has to follow the same choices.
 */
export interface Choices {
  /**
   * A comparison with a NaN. 'as-cpp': as C++ and IEEE 754 have it, != is true and every other comparison is false.
   * 'true': every comparison is true, so that a monitor of the form "value > limit" reports a broken sensor.
   */
  nan: 'as-cpp' | 'true';
  /** An integer result that its type cannot hold. 'wrap': modulo 2 to the number of bits. 'saturate': the nearest value that the type holds. */
  overflow: 'wrap' | 'saturate';
}

export const CHOICES: Choices = { nan: 'as-cpp', overflow: 'wrap' };
