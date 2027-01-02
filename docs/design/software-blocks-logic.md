# Logic blocks: what each element computes

This page gives the meaning of every element of a logic block (#448). The evaluator in `src/core/blocks/logic/` follows it, and the generated C++ (#449) has to give the same results. The rules have numbers, so that a test, a comment or a review can name one.

**Early part.** The elements, the evaluator and the rules exist in memory only. Nothing is stored, shown, checked or generated yet. Where the design page of #427 says something else, that page wins.

> **Not compared with Simulink by a run.** The gates follow the text of the [Logical Operator block](https://www.mathworks.com/help/simulink/slref/logicaloperator.html) (MathWorks, read for R2026b on 2027-01-01). No test was run in MATLAB.

## 1. Rules for all elements

1. **The list is closed** (next section). Nothing is added without a decision of the owner. Anything else is refused, with the advice to use a code block.
2. **A logic block gives booleans only.** A number that reaches a port of the block is refused, also when it is only passed on.
3. **Types**: `boolean`, `float32`, `float64`, and integers of 8, 16, 32 and 64 bits, signed and unsigned. Nothing is converted. Two numbers that meet have the same type and the same unit. Two spellings of one unit are the same unit. A number with a unit and one without do not match.
4. **Lengths**: a line carries one value or a vector. All elements work value by value, and one value that meets a vector is used for each of its places. Vectors that meet have the same length. The only exception is a gate with one port, rule 12.
5. A vector of length 1 stays a vector. It does not meet a vector of 3. (Simulink treats it as one value.)
6. An element that remembers something does so for each place of a vector on its own.
7. **Ports have numbers**, from 1. Each port has exactly one line. Two lines to one port are refused, and none of them is chosen.
8. **Order**: an element is worked out after all that it reads. Of those that are ready, the one with the lowest permanent ID goes first, compared by its characters. The place in a list means nothing. So after a merge the same elements and lines give the same order, results and findings, however the lists were joined.
9. **A loop needs a unit delay.** All other elements, time delays too, use the value of the same step.
10. **A time** passes between steps. At the step at which the value changes, 0 s have passed, and n steps later n × dt have passed. A time T is reached at the first step with n × dt ≥ T. It is rounded up to whole steps, never early: n = ceil(T/dt − 1e-9 × max(1, T/dt)), and at least 1 for any time above 0. The small part taken away is only for the rounding error of the division. Only a time of exactly 0 s takes 0 steps. 2 s at 0.01 s is reached 200 steps after the change, that is at the 201st step with the new value. 1 s at 0.3 s is reached 4 steps after it. This follows the words of Stateflow, where [`duration`](https://www.mathworks.com/help/stateflow/ug/implement-time-based-logic.html) is the time elapsed since the condition became true. That documentation gives no example in steps. A block with a time delay needs a rate, and dt is the same at every step.

### The list

`src/core/blocks/logic/elements/` has one definition for each, and a test compares this table with them. The order is that of the palette.

| Kind | Name | Group | Gives | Rules |
|---|---|---|---|---|
| `AND` | AND | Gates | true when all are true | 11, 12, 13, 14 |
| `OR` | OR | Gates | true when at least one is true | 11, 12, 13, 14 |
| `XOR` | XOR | Gates | true when an odd number are true | 11, 12, 13, 14 |
| `NAND` | NAND | Gates | true when at least one is false | 11, 12, 13, 14 |
| `NOR` | NOR | Gates | true when none is true | 11, 12, 13, 14 |
| `NXOR` | NXOR | Gates | true when an even number are true | 11, 12, 13, 14 |
| `NOT` | NOT | Gates | the opposite | 11, 15 |
| `compare` | Comparison | Comparison | port 1 compared with port 2 | 16, 17, 18, 19 |
| `select` | Select | Values | port 2 or port 3, as port 1 says | 20 |
| `constant` | Constant | Values | its value | 21 |
| `latch` | Latch | Memory and time | true from set until reset | 22 |
| `edge` | Edge detect | Memory and time | true at the step of a change | 23 |
| `on-delay` | On delay | Memory and time | true after a time of true | 10, 24, 26 |
| `off-delay` | Off delay | Memory and time | false after a time of false | 10, 25, 26 |
| `unit-delay` | Unit delay | Memory and time | the value of the step before | 9, 27 |
| `add` | Add | Arithmetic | port 1 + port 2 | 29, 30, 31 |
| `subtract` | Subtract | Arithmetic | port 1 − port 2 | 29, 30, 31 |
| `negate` | Negate | Arithmetic | −port 1 | 29, 30, 31 |
| `abs` | Abs | Arithmetic | the size of port 1, without its sign | 29, 30, 31 |
| `min` | Min | Arithmetic | the smaller of port 1 and port 2 | 29, 30 |
| `max` | Max | Arithmetic | the larger of port 1 and port 2 | 29, 30 |
| `multiply` | Multiply by a constant | Arithmetic | port 1 × constant | 28, 29, 30, 31 |

## 2. Gates

11. The values are booleans. A number is refused. Simulink takes a number too, and reads any value but 0 as true. Here a comparison has to say so.
12. All gates but NOT have one port or many. **One port with a vector** gives one value for the whole vector. One port with one value is worked out as a vector of one: AND, OR and XOR give that value, and NAND, NOR and NXOR its opposite.
13. **Several ports** work value by value, and give a vector when one of them is a vector.
14. AND is true when all are true. OR is true when at least one is true. XOR is true when an odd number are true. NAND, NOR and NXOR give the opposite of these three, for any number of values: NAND is true when at least one is false, NOR when none is true, NXOR when an even number are true, and none is even too. The page of the Logical Operator block says the same: NXOR is "TRUE if an even number of inputs are TRUE". So NXOR of three true values is false. It does not ask whether all are equal.
15. NOT always has one port. A vector gives a vector of the same length.

| a | b | AND | OR | XOR | NAND | NOR | NXOR |
|---|---|---|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 | 1 | 1 | 1 |
| 0 | 1 | 0 | 1 | 1 | 1 | 0 | 0 |
| 1 | 0 | 0 | 1 | 1 | 1 | 0 | 0 |
| 1 | 1 | 1 | 1 | 0 | 0 | 0 | 1 |

| a | NOT |
|---|---|
| 0 | 1 |
| 1 | 0 |

| Ports | Example | AND | OR | XOR | NAND | NOR | NXOR |
|---|---|---|---|---|---|---|---|
| one vector | [1,0,1] | 0 | 1 | 0 | 1 | 0 | 1 |
| three values | 1, 1, 1 | 1 | 1 | 1 | 0 | 0 | 0 |
| vector and value | [0,0,1], 1 | [0,0,1] | [1,1,1] | [1,1,0] | [1,1,0] | [0,0,0] | [0,0,1] |
| two vectors | [0,0,1,1], [0,1,0,1] | [0,0,0,1] | [0,1,1,1] | [0,1,1,0] | [1,1,1,0] | [1,0,0,0] | [1,0,0,1] |
| vectors of 3 and 2 | | refused | refused | refused | refused | refused | refused |

## 3. Comparison

16. `==`, `!=`, `<`, `<=`, `>`, `>=` of port 1 with port 2. Both are numbers. Two booleans are compared with XOR.
17. The comparison is exact. In `float64`, 0.1 + 0.2 is not equal to 0.3. −0 is equal to 0.
18. `==` and `!=` on `float32` and `float64` can have a **tolerance**, in the unit of the values. `==` is then true when |a − b| ≤ tolerance, with the difference rounded to the type. `!=` is the opposite. Two infinite values of the same sign are equal.
19. **NaN**: when one value is a NaN, or both are, `!=` is true, and every other comparison is false, as in C++. This holds with a tolerance too. Decided by the owner on 2027-01-01, for the time being (section 8).

| | `==` | `!=` | `<` | `<=` | `>` | `>=` |
|---|---|---|---|---|---|---|
| a less than b | 0 | 1 | 1 | 1 | 0 | 0 |
| a equal to b | 1 | 0 | 0 | 1 | 0 | 1 |
| a greater than b | 0 | 1 | 0 | 0 | 1 | 1 |
| one is a NaN, or both | 0 | 1 | 0 | 0 | 0 | 0 |

## 4. Select and constant

20. **Select**: port 1 is a boolean. True gives port 2, false gives port 3. Ports 2 and 3 have the same type and unit, and can be booleans.
21. **Constant**: one value or a vector, with its type, and a unit if it has one. A value that the type cannot hold is refused, and so is one that is not finite. A `float32` takes the nearest value. The generated code has to write that value, and not the text that a person typed.

| Port 1 | Gives |
|---|---|
| 1 | port 2 |
| 0 | port 3 |

## 5. Elements that remember

22. **Latch**: port 1 sets, port 2 resets. An option says which one wins, normally reset. Another option gives the value before the first step, normally false. The result is that of the same step.

| Set | Reset | Reset wins | Set wins |
|---|---|---|---|
| 0 | 0 | as before | as before |
| 0 | 1 | 0 | 0 |
| 1 | 0 | 1 | 1 |
| 1 | 1 | 0 | 1 |

23. **Edge detect**: rising, falling or both. It compares with the step before. The first step gives false, also when the value is true.

| Step before | Now | Rising | Falling | Both |
|---|---|---|---|---|
| none | 0 or 1 | 0 | 0 | 0 |
| 0 | 0 | 0 | 0 | 0 |
| 0 | 1 | 1 | 0 | 1 |
| 1 | 0 | 0 | 1 | 1 |
| 1 | 1 | 0 | 0 | 0 |

24. **On delay**: true when the value has been true at every step since the time began, and the time is reached. False at once when the value is false. The count then begins again.
25. **Off delay**: false when the value has been false at every step since the time began, and the time is reached. True at once when the value is true. Before something true has come, it is false.
26. A time of 0 s changes nothing. Any longer time, up to one step, takes one step. The count stops when the time is reached, so it cannot grow too large. A time of more than 100 million steps is refused, as in a chart: beyond that the slack of rule 10 is a large part of a step.

With 2 s at 0.5 s (4 steps):

| Step | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| value | 0 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 |
| seconds since the change | | 0 | 0.5 | 1 | 1.5 | 2 | 0 | 0.5 | 1 | 1.5 | 2 |
| on delay | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| off delay | 0 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 |

27. **Unit delay**: gives what arrived at the step before. At the first step it gives its start value, which is used for each place of a vector. It states its type, length and unit, so that the types in a loop are known without guessing. What arrives has to be just that.

| Step | 1 | 2 | 3 |
|---|---|---|---|
| value | a | b | c |
| unit delay | start | a | b |

## 6. Arithmetic

Arithmetic is allowed only on the way to a comparison. The result keeps the type and the unit.

| Element | Gives |
|---|---|
| add | port 1 + port 2 |
| subtract | port 1 − port 2 |
| min, max | the smaller, the larger of port 1 and port 2 |
| negate | −port 1 |
| abs | the size of port 1, without its sign |
| multiply by a constant | port 1 × constant |

28. The constant of a multiplication has the type of port 1 and no unit. Two signals cannot be multiplied: that is a code block.
29. **Floating point** follows IEEE 754, rounded to the nearest value. Each single result is rounded to its type at once. A result that is too large is infinite.
30. A result that a NaN goes into is a NaN, also for min and max. So a broken sensor always arrives at the comparison, and rule 19 decides. `std::min`, `std::max` and `std::fmin` do not do this. **A NaN can also come out where none went in: infinity minus infinity gives a NaN.** So the fault monitor does not see two infinite sensors of the same sign.
31. **Integers wrap around**: the exact result is worked out first, and then brought back into the type modulo 2 to the number of bits. Decided by the owner on 2027-01-01, for now (section 8).

| Type | Holds | Largest + 1 gives | Smallest − 1 gives |
|---|---|---|---|
| `int8` | −128 to 127 | −128 | 127 |
| `int16` | −32768 to 32767 | −32768 | 32767 |
| `int32` | −2³¹ to 2³¹ − 1 | −2³¹ | 2³¹ − 1 |
| `int64` | −2⁶³ to 2⁶³ − 1 | −2⁶³ | 2⁶³ − 1 |
| `uint8` | 0 to 255 | 0 | 255 |
| `uint16` | 0 to 65535 | 0 | 65535 |
| `uint32` | 0 to 2³² − 1 | 0 | 2³² − 1 |
| `uint64` | 0 to 2⁶⁴ − 1 | 0 | 2⁶⁴ − 1 |

So for a signed type, negate and abs of the smallest value give the smallest value again. For an unsigned type, negate of 5 in `uint8` gives 251, and 3 − 5 gives 254.

## 7. The fault monitor

`abs(a − b) > limit`, on delay 2 s, then a latch with a reset. At dt = 0.01 s:

- The fault comes at the 201st step at which the difference is over the limit, 2 s after the first one, and not before.
- A drop at step 200, one step before, starts the count again. The fault then comes at step 401.
- A difference that is just the limit is not over it.
- While the fault is still there, reset wins. Without reset the latch is set again at once.

## 8. A NaN and an overflow: nothing is hidden

The owner decided on 2027-01-01, for the time being: a comparison with a NaN is as in C++ (rule 19), and integers wrap around (rule 31). "This kind of logic should be explicitly added": the tool adds no protection that nobody sees. Who wants a NaN or an overflow handled draws it. Both examples are traces, and the tables show some of their rows.

**How to catch a NaN.** Compare a value with itself. `a != a` is true only for a NaN. In a fault monitor, take the difference and not the two sensors: it is a NaN when one sensor is a NaN, and also for infinity minus infinity, which gives a NaN.

1. Subtract b from a. Lead the result to both ports of a comparison `!=`. It is true only for a NaN.
2. Lead the same result through abs to the comparison `> limit`, as before.
3. Lead both comparisons to an OR, and the OR to the on delay.

| a | b | without the guard | with it |
|---|---|---|---|
| 10 | 4 | 1 | 1 |
| 10 | 5 | 0 | 0 |
| NaN | 9 | 0 | 1 |
| ∞ | ∞ | 0 | 1 |

Trace: `guard-nan`, with a limit of 5.

**How to guard against an overflow.** The best guard is a type that is large enough: when a and b come as `int16` and hold only what an `int8` can, their difference always fits. Where that is not possible, for `a − b` in a signed type:

1. Subtract b from a. Compare a, b and the result with a constant 0, each with `<`.
2. XOR of the signs of a and b: they are unlike. XOR of the signs of a and the result: the sign has turned.
3. AND of the two. It is true just when the difference did not fit. For `a + b`, step 2 begins with an NXOR: the signs are alike.
4. Compare the result with the limit (`>`) and with the negative limit (`<`). Do not use abs here: the size of the smallest value does not fit, so in `int8` abs(−128) is −128.
5. Lead both comparisons and the AND to an OR.

| a | b | a − b | abs(a − b) > 100 | with the guard |
|---|---|---|---|---|
| 51 | −50 | 101 | 1 | 1 |
| 100 | −100 | 200, wraps to −56 | 0 | 1 |
| −128 | 0 | −128 | 0 | 1 |
| 100 | 50 | 50 | 0 | 0 |

Trace: `guard-overflow`, in `int8` with a limit of 100. In an unsigned type, subtract the smaller from the larger: `max(a, b) − min(a, b)` always fits.

## 9. How to add an element

The owner decides it first, because the list is closed. Then:

1. **Write `src/core/blocks/logic/elements/<kind>.ts`**, with the kind in small letters as the name of the file. `definition.ts` says what each part means, and the typecheck names a part that is missing. For a gate, an operation or a time delay, `families.ts` has most of it. `shapeRules.ts` has the rules on types, units and lengths, and `cpp.ts` what the C++ needs for integers and constants.
2. **Add it to `ELEMENTS` in `elements/index.ts`**, at its place in the palette: one import and one name.
3. **Work out a trace by hand**, `test/fixtures/blocks/traces/logic/<name>.trace`: every row of the truth table, the first step, and the limits.
4. **Add the diagram of the trace** to `test/blocks/logic/diagrams.ts`. Together, the diagrams use each option.
5. **Describe it on this page**: a row in the list of section 1, and a rule.
6. **Run** `npm run typecheck`, `npx vitest run test/blocks/logic` and `node scripts/logicCpp.mjs`.

These are two new files and three changed ones. The evaluator, the order, the rules, the tests and the comparison with the C++ read the list, and need no change. `test/blocks/logic/elements.test.ts` fails when a part, the trace or the entry here is missing, and when another file names an element.

## 10. For the generator (#449)

- **Each definition has its C++17** in `cpp`. Without memory it is one expression that has just the type of the result. With memory it is the fields, their start, and the lines of a step. A unit delay also has lines for the end of the step. They need `<cstdint>` and `<cmath>`.
- **Give each result a name**, constants too: an expression may write a value more than once. A literal in place gives the same value, but GCC with `-Wextra` warns of some, for example an unsigned value `>= 0U`.
- **Give each port a name of its own when one integer is led to two ports** of an element: `const std::int8_t v2 = v1;`. `v1 == v1` on integers does not compile with `-Wall -Werror`, in comparisons, min and max, with GCC and Clang. With the second name it does. The script compiles it that way.
- **`node scripts/logicCpp.mjs`** compiles the C++ of every element, runs it on limits and random values, and compares it with the evaluator, with `-fsanitize=undefined` and once more with `-O2`. It takes a few seconds. Without a compiler it says that it compared nothing.
- **Integers** are computed in an unsigned type of 32 or 64 bits, because a signed overflow is undefined behaviour, and `uint16_t` times `uint16_t` is computed as `int`. The way back to a signed type keeps the low bits: a rule from C++20 on, and before that a promise of GCC, Clang and MSVC.
- **Floating point** needs strict IEEE 754: no `-ffast-math`, and no joining of a multiplication and an addition into one operation (`-ffp-contract=off`). GCC on arm64 joins them without this flag, over several statements and with `-std=c++17` too: then `a * 0.1 - b > 0` gives true where b is just a × 0.1 and the evaluator gives false. The script looks at one element at a time, so it cannot find this. Rule 29 rounds after each operation, so `FLT_EVAL_METHOD` has to be 0.
- The sign of a zero can differ between the evaluator and the C++ in min and max. No element can tell 0 from −0.
- The traces in `test/fixtures/blocks/traces/logic/` are there to be run against the C++ as well. `test/blocks/logic/diagrams.ts` has the diagram of each.
