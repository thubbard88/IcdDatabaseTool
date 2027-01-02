# Logic blocks: what each element computes

This page gives the meaning of every element of a logic block (#448). The evaluator in `src/core/blocks/logic/` follows it, and the generated C++ (#449) has to give the same results. The rules have numbers, so that a test, a comment or a review can name one.

**Early part.** The elements, the evaluator and the rules exist in memory only. Nothing is stored, shown, checked or generated yet. Where the design page of #427 says something else, that page wins.

> **Not compared with Simulink by a run.** The gates follow the text of the [Logical Operator block](https://www.mathworks.com/help/simulink/slref/logicaloperator.html) (MathWorks, read for R2026b on 2027-01-01). No test was run in MATLAB.

## 1. Rules for all elements

1. **The list is closed**: AND, OR, XOR, NOT, comparison, select, latch, edge detect, on delay, off delay, unit delay, constant, add, subtract, negate, abs, min, max, multiply by a constant. Nothing is added without a decision of the owner. Anything else is refused, with the advice to use a code block.
2. **A logic block gives booleans only.** A number that reaches a port of the block is refused, also when it is only passed on.
3. **Types**: `boolean`, `float32`, `float64`, and integers of 8, 16, 32 and 64 bits, signed and unsigned. Nothing is converted. Two numbers that meet have the same type and the same unit. Two spellings of one unit are the same unit. A number with a unit and one without do not match.
4. **Lengths**: a line carries one value or a vector. All elements work value by value, and one value that meets a vector is used for each of its places. Vectors that meet have the same length. The only exception is a gate with one port, rule 12.
5. A vector of length 1 stays a vector. It does not meet a vector of 3. (Simulink treats it as one value.)
6. An element that remembers something does so for each place of a vector on its own.
7. **Ports have numbers**, from 1. Each port has exactly one line. Two lines to one port are refused, and none of them is chosen.
8. **Order**: an element is worked out after all that it reads. Of those that are ready, the one with the lowest permanent ID goes first, compared by its characters. The place in a list means nothing. So after a merge the same elements and lines give the same order, results and findings, however the lists were joined.
9. **A loop needs a unit delay.** All other elements, time delays too, use the value of the same step.
10. **A time** passes between steps. At the step at which the value changes, 0 s have passed, and n steps later n × dt have passed. A time T is reached at the first step with n × dt ≥ T. It is rounded up to whole steps, never early: n = ceil(T/dt − 1e-9 × max(1, T/dt)), and at least 1 for any time above 0. The small part taken away is only for the rounding error of the division. Only a time of exactly 0 s takes 0 steps. 2 s at 0.01 s is reached 200 steps after the change, that is at the 201st step with the new value. 1 s at 0.3 s is reached 4 steps after it. This follows the words of Stateflow, where [`duration`](https://www.mathworks.com/help/stateflow/ug/implement-time-based-logic.html) is the time elapsed since the condition became true. That documentation gives no example in steps. A block with a time delay needs a rate, and dt is the same at every step.

## 2. Gates

11. The values are booleans. A number is refused. Simulink takes a number too, and reads any value but 0 as true. Here a comparison has to say so.
12. AND, OR and XOR have one port or many. **One port with a vector** gives one value for the whole vector. One port with one value gives that value.
13. **Several ports** work value by value, and give a vector when one of them is a vector.
14. AND is true when all are true. OR is true when at least one is true. XOR is true when an odd number are true.
15. NOT always has one port. A vector gives a vector of the same length.

| a | b | AND | OR | XOR |
|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 |
| 0 | 1 | 0 | 1 | 1 |
| 1 | 0 | 0 | 1 | 1 |
| 1 | 1 | 1 | 1 | 0 |

| a | NOT |
|---|---|
| 0 | 1 |
| 1 | 0 |

| Ports | Example | AND | OR | XOR |
|---|---|---|---|---|
| one vector | [1,0,1] | 0 | 1 | 0 |
| three values | 1, 1, 1 | 1 | 1 | 1 |
| vector and value | [0,0,1], 1 | [0,0,1] | [1,1,1] | [1,1,0] |
| two vectors | [0,0,1,1], [0,1,0,1] | [0,0,0,1] | [0,1,1,1] | [0,1,1,0] |
| vectors of 3 and 2 | | refused | refused | refused |

NAND, NOR and NXOR are an open question. Each would be one line in `types.ts`, `values.ts` and `rules.ts`, and a table here.

## 3. Comparison

16. `==`, `!=`, `<`, `<=`, `>`, `>=` of port 1 with port 2. Both are numbers. Two booleans are compared with XOR.
17. The comparison is exact. In `float64`, 0.1 + 0.2 is not equal to 0.3. −0 is equal to 0.
18. `==` and `!=` on `float32` and `float64` can have a **tolerance**, in the unit of the values. `==` is then true when |a − b| ≤ tolerance, with the difference rounded to the type. `!=` is the opposite. Two infinite values of the same sign are equal.
19. **NaN is an open question** (section 8). Until it is answered: `!=` is true, and every other comparison is false, as in C++. This holds with a tolerance too.

| | `==` | `!=` | `<` | `<=` | `>` | `>=` |
|---|---|---|---|---|---|---|
| a less than b | 0 | 1 | 1 | 1 | 0 | 0 |
| a equal to b | 1 | 0 | 0 | 1 | 0 | 1 |
| a greater than b | 0 | 1 | 0 | 0 | 1 | 1 |
| a NaN, as in C++ (today) | 0 | 1 | 0 | 0 | 0 | 0 |
| a NaN, the other answer | 1 | 1 | 1 | 1 | 1 | 1 |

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
30. A result that a NaN goes into is a NaN, also for min and max. So a broken sensor always arrives at the comparison, and rule 19 decides. `std::min`, `std::max` and `std::fmin` do not do this. A NaN can also come out where none went in: ∞ − ∞ is a NaN. So the fault monitor does not see two infinite sensors of the same sign, as long as rule 19 is as in C++.
31. **Integers**: the exact result is worked out first, and then brought back into the type. How is an open question (section 8). Until it is answered it **wraps**: modulo 2 to the number of bits.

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

## 8. Open questions

Both answers of questions 1 and 2 are built and tested. `src/core/blocks/logic/choices.ts` says which one holds.

1. **What does a comparison with a NaN give?** As in C++, the fault monitor above never reports a sensor that gives NaN. If every comparison with a NaN is true, it does. But a check of the form `value < limit`, where true means good, then passes a NaN. *Advice: neither answer is right for every diagram. An element "is NaN" would let the diagram say it, and it needs a decision, because the list is closed.*
2. **What does an integer overflow give?** Wrapping is what Simulink does unless [Saturate on integer overflow](https://www.mathworks.com/help/simulink/slref/sum.html) is switched on. It can hide a fault: in `int8`, 100 − (−100) gives −56, and its size 56 is not over a limit of 100. Saturating gives 127, which is. But in an unsigned type, 3 − 5 saturates to 0, which hides the difference, and wraps to 254, which reports it. *Advice: saturate, and refuse subtract and negate on unsigned types.*
3. **Are NAND, NOR and NXOR on the list?** They are left out.

## 9. For the generator (#449)

- A signed overflow is undefined behaviour in C++. To wrap, compute in an unsigned type of at least 32 bits, and convert back. `uint16_t` times `uint16_t` is computed as `int` and can overflow, so convert to `uint32_t` first. Converting back to a signed type is defined from C++20 on. Before that the compiler decides.
- To saturate, test before the operation, or compute in a wider type. There is no standard wider type for 64 bits.
- Floating point needs strict IEEE 754: no `-ffast-math`, and no joining of a multiplication and an addition into one operation (`-ffp-contract=off`). Rule 29 rounds after each operation.
- The traces in `test/fixtures/blocks/traces/logic/` are there to be run against the C++ as well. `test/blocks/logic/diagrams.ts` has the diagram and the choices of each.
