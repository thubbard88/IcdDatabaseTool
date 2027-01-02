# Logic blocks: what each element computes

This page gives the meaning of every element of a logic block (#448). The evaluator in `src/core/blocks/logic/` follows it, and the generated C++ (#449) has to give the same results. The rules have numbers, so that a test, a comment or a review can name one.

Logic diagrams are stored, and Checks says their faults by the rule `logic`, each with the way to the element or port. All are errors, as the block cannot run with them. The screen Blocks draws and edits them (#450). Their C++ is made by `src/core/blocks/generate/logic.ts` (#449). `logicOf` makes a diagram from the records, and `logicFaults` says what is wrong with it: one cause gives one fault. Where the design page of #427 says something else, that page wins.

> **Not compared with Simulink by a run.** The gates follow the text of the [Logical Operator block](https://www.mathworks.com/help/simulink/slref/logicaloperator.html) (MathWorks, read for R2026b on 2027-01-01). No test was run in MATLAB.

## 1. Rules for all elements

1. **The list is closed** (next section). Nothing is added without a decision of the owner. Anything else is refused, with the advice to use a code block.
2. **A logic block gives booleans only.** A number or an enumeration that reaches a port of the block is refused, also when it is only passed on.
3. **Types**: `boolean`, `float32`, `float64`, integers of 8, 16, 32 and 64 bits, signed and unsigned, and enumerations. Nothing is converted. Two enumerations are the same type only when they have the same ID. Two numbers that meet have the same type and the same unit. Two spellings of one unit are the same unit. A number with a unit and one without do not match.
4. **Lengths**: a line carries one value or a vector. All elements work value by value, and one value that meets a vector is used for each of its places. Vectors that meet have the same length. The only exception is a gate with one port, rule 12.
5. A vector has 1 to 65,535 places, and a gate as many ports. A vector of length 1 stays a vector. It does not meet a vector of 3. (Simulink treats it as one value.)
6. An element that remembers something does so for each place of a vector on its own.
7. **Ports have numbers**, from 1. Each port has exactly one line. Two lines to one port are refused, and none of them is chosen.
8. **Order**: an element is worked out after all that it reads. Of those that are ready, the one with the lowest permanent ID goes first, compared by its characters. The place in a list means nothing. So after a merge the same elements and lines give the same order, results and findings, however the lists were joined.
9. **A loop needs a unit delay.** All other elements, time delays too, use the value of the same step.
10. **A time** passes between steps. At the step at which the value changes, 0 s have passed, and n steps later n × dt have passed. A time T is reached at the first step with n × dt ≥ T. It is rounded up to whole steps, never early: n = ceil(T/dt − 1e-9 × max(1, T/dt)), and at least 1 for any time above 0. The small part taken away is only for the rounding error of the division. Only a time of exactly 0 s takes 0 steps. 2 s at 0.01 s is reached 200 steps after the change, that is at the 201st step with the new value. 1 s at 0.3 s is reached 4 steps after it. This follows the words of Stateflow, where [`duration`](https://www.mathworks.com/help/stateflow/ug/implement-time-based-logic.html) is the time elapsed since the condition became true. That documentation gives no example in steps. A block with a time delay needs a rate, and dt is the same at every step. A time is written in ms or s. The steps are counted by `src/core/blocks/steps.ts`, for charts too.

### The list

Each element has one definition in `src/core/blocks/logic/elements/`. This list and section 11 are written from the definitions by a script. The order is that of the palette.

<!-- list of elements: written by node scripts/writeLogicPage.mjs -->

| Element | Kind | Group | Ports | Gives |
|---|---|---|---|---|
| [AND](#and) | `AND` | Gates | 1 or more | True when all values are true. |
| [OR](#or) | `OR` | Gates | 1 or more | True when at least one value is true. |
| [XOR](#xor) | `XOR` | Gates | 1 or more | True when an odd number of values are true. |
| [NAND](#nand) | `NAND` | Gates | 1 or more | True when at least one value is false. |
| [NOR](#nor) | `NOR` | Gates | 1 or more | True when no value is true. |
| [NXOR](#nxor) | `NXOR` | Gates | 1 or more | True when an even number of values are true, and none is even too. |
| [NOT](#not) | `NOT` | Gates | 1 | The opposite of the value. |
| [Comparison](#comparison-compare) | `compare` | Comparison | 1 or 2 | Port 1 compared with port 2, or with a value that is written in the element. |
| [Select](#select-select) | `select` | Values | 3 | Port 2 when port 1 is true, and port 3 when it is false. |
| [Constant](#constant-constant) | `constant` | Values | 0 | Its value, the same at every step. |
| [Latch](#latch-latch) | `latch` | Memory and time | 2 | True from set until reset. |
| [Edge detect](#edge-detect-edge) | `edge` | Memory and time | 1 | True at the step at which the value changes: from false to true, from true to false, or both. |
| [On delay](#on-delay-on-delay) | `on-delay` | Memory and time | 1 | True when the value has been true for the whole time. |
| [Off delay](#off-delay-off-delay) | `off-delay` | Memory and time | 1 | False when the value has been false for the whole time. |
| [Unit delay](#unit-delay-unit-delay) | `unit-delay` | Memory and time | 1 | The value of the step before. |
| [Add](#add-add) | `add` | Arithmetic | 2 | Port 1 + port 2. |
| [Subtract](#subtract-subtract) | `subtract` | Arithmetic | 2 | Port 1 − port 2. |
| [Negate](#negate-negate) | `negate` | Arithmetic | 1 | Port 1 with the other sign. |
| [Abs](#abs-abs) | `abs` | Arithmetic | 1 | The size of port 1, without its sign. |
| [Min](#min-min) | `min` | Arithmetic | 2 | The smaller of port 1 and port 2. |
| [Max](#max-max) | `max` | Arithmetic | 2 | The larger of port 1 and port 2. |
| [Multiply by a constant](#multiply-by-a-constant-multiply) | `multiply` | Arithmetic | 1 | Port 1 × a constant. |

<!-- end: list of elements -->

## 2. Gates

11. The values are booleans. A number is refused. Simulink takes a number too, and reads any value but 0 as true. Here a comparison has to say so.
12. All gates but NOT have one port or many. **One port with a vector** gives one value for the whole vector. One port with one value is worked out as a vector of one: AND, OR and XOR give that value, and NAND, NOR and NXOR its opposite.
13. **Several ports** work value by value, and give a vector when one of them is a vector.
14. AND is true when all are true. OR is true when at least one is true. XOR is true when an odd number are true. NAND, NOR and NXOR give the opposite of these three, for any number of values: NAND is true when at least one is false, NOR when none is true, NXOR when an even number are true, and none is even too. The page of the Logical Operator block says the same: NXOR is "TRUE if an even number of inputs are TRUE". So NXOR of three true values is false. It does not ask whether all are equal.
15. NOT always has one port. A vector gives a vector of the same length.

## 3. Comparison

16. `==`, `!=`, `<`, `<=`, `>`, `>=` of port 1 with port 2, or with a value that is written in the element. Then it has one port, and `type` says the type and unit of the value (rule 32). Both sides are numbers, or both are the same enumeration: then only `==` and `!=` are allowed, as an enumeration has no order. Two booleans are compared with XOR.
17. The comparison is exact. In `float64`, 0.1 + 0.2 is not equal to 0.3. −0 is equal to 0.
18. `==` and `!=` on `float32` and `float64` can have a **tolerance**, in the type and unit that `type` says. They are those of the ports. `==` is then true when |a − b| ≤ tolerance, with the difference rounded to the type. `!=` is the opposite. Two infinite values of the same sign are equal.
19. **NaN**: when one value is a NaN, or both are, `!=` is true, and every other comparison is false, as in C++. This holds with a tolerance too. Decided by the owner on 2027-01-01, for the time being (section 8).

## 4. Select, constant, and what is written in an element

20. **Select**: port 1 is a boolean. True gives port 2, false gives port 3. Ports 2 and 3 have the same type and unit, and can be booleans or enumerations.
21. **Constant**: one value or a vector, with its type, and a unit if it has one. The generated code has to write that value, and not the text that a person typed.
32. **What is written in an element** is text, as it is stored: `true`, `false`, a decimal number such as `-1.5e3`, or the ID of a value of an enumeration. `nan` and `inf` are refused, and so is a number that the type cannot hold. A `float32` takes the nearest value. Integers are exact in all 64 bits, and can be written as `3e3` or `5.0` too. Charts read numbers by the same function. One text stands for all places of a vector, or there is one for each place. An element with such a value also holds its type and unit, and they have to be those of the port. So when the unit of a port changes, the number is not read in another unit without a word. Only the constant of a multiplication has no type of its own.
33. **Where no value is written**, a constant and the start value of a unit delay are 0, `false`, or the value of the enumeration with the number 0. When the enumeration has none, one has to be chosen.

## 5. Elements that remember

22. **Latch**: port 1 sets, port 2 resets. An option says which one wins, normally reset. Another option gives the value before the first step, normally false. The result is that of the same step.
23. **Edge detect**: rising, falling or both. It compares with the step before. The first step gives false, also when the value is true.
24. **On delay**: true when the value has been true at every step since the time began, and the time is reached. False at once when the value is false. The count then begins again.
25. **Off delay**: false when the value has been false at every step since the time began, and the time is reached. True at once when the value is true. Before something true has come, it is false.
26. A time of 0 s changes nothing. Any longer time, up to one step, takes one step. The count stops when the time is reached, so it cannot grow too large. A time of more than 100 million steps is refused, as in a chart: beyond that the slack of rule 10 is a large part of a step.
27. **Unit delay**: gives what arrived at the step before. At the first step it gives its start value, which is used for each place of a vector. It states its type, length and unit, so that the types in a loop are known without guessing. What arrives has to be just that.

## 6. Arithmetic

Arithmetic is allowed only on the way to a comparison. The result keeps the type and the unit.

28. The constant of a multiplication has the type of port 1 and no unit. For a vector there is one constant, or one for each place. Two signals cannot be multiplied: that is a code block.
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

1. **Choose the kind.** It is stored and never changes. It may not be a word that the other files of `src/core/blocks/logic` use as the name of a field, such as `count` or `value`: a test would take that for the element.
2. **Write `src/core/blocks/logic/elements/<kind>.ts`**, with the kind in small letters as the name of the file. `definition.ts` says what each part means, and the typecheck names a part that is missing. Begin from the element that is most like it:

   | The new element | Begin from |
   |---|---|
   | a gate, an operation on numbers, a time delay | `and.ts`, `add.ts`, `on-delay.ts`. `families.ts` has most of it |
   | no memory, ports of different types | `select.ts` |
   | memory, known before the first step | `latch.ts` |
   | memory, and the first step is special | `edge.ts` |
   | a value that is written in it | `multiply.ts`, or `compare.ts` when the value has a type and unit |

   - **The type rule** (`gives`) is built from `shapeRules.ts`. With more than one port it needs `lengthProblem`. Two ports that have to match need `pairProblem`, which also looks at the unit.
   - **Memory** is one value for each place: a count, or a value of the type that the element gives. Without a value before the first step, `start` gives nothing and `held` is then `undefined`. Write the rule once, as a function that `evaluate` and `next` both call.
   - **`cpp.loop`** is needed when the element has `gathers`, or `ports: 'inputs'`: when it takes any number of values. It gives the same result as `expression`, one value after the other. `expression` is used up to 64 ports, and the loop for more, and for one port with a vector. The gates have both from `gate` in `families.ts`. "has all its parts" fails when it is missing, and `test/blocks/generate/logic.test.ts` when it gives something else.
   - **C++ with memory** may have more fields than that, such as one that says whether there was a step before. Each field needs a start: `literal(type, unwritten(type)!)` is the zero of any type. `cpp.ts` has what integers and constants need.
   - **An option** has the name and the form of a field of `LogicElement` in `software-blocks.md`. No test says so when it has not: then the stored form changes first (`change-stored-data`).
   - **What a newly placed element begins with** (`begins`): its options, so that no check finds anything wrong. Without it the screen could not place it.
   - **The screen** (#450) needs nothing more: the palette, the face, the ports, the controls, the help and "Try it" come from the definition. It draws a control by the field name of the option.
     - A number that has a unit is `value`, `tolerance` or `start`, with `type` beside it. Only of these the screen asks again when the unit of the port changes (`NUMBER_OPTIONS` in `logic/edit.ts`). Another name needs an entry there.
     - In `choices`, the first is what holds when nothing is stored.
     - `face` says each option that changes what comes out, or two elements that do different things look the same. It leaves the unit out: the screen writes it after the face, so a number comes last.
   - **The need**: `FIRST_NEED`. Once a version with blocks is published, it is `'logic-element-<kind>'`.
3. **Work out its `cases` by hand** from the rule, and never copy them from `evaluate`. When `evaluate` and `cpp` have the same mistake, only a case finds it. So write a case for every row of the truth table, with memory **from each state**, the first step, the limits of an integer, infinite values and a NaN, a vector, and each choice of each option.
4. **Add it to `ELEMENTS` in `elements/index.ts`**, at its place in the palette: one import and one name.
5. **Run** `node scripts/writeLogicPage.mjs`, which writes this page, then `npm run typecheck` and `npx vitest run test/blocks/logic test/blocks/generate/logic`. The tests compile the C++ too. Where there is no compiler they leave that out: `node scripts/logicCpp.mjs --require` then fails and says so.

So it is one new file and one entry in the list, and the page that the script writes.

| The mistake | What fails |
|---|---|
| a part is missing | the typecheck, and "has all its parts" in `elements.test.ts` |
| a case is wrong, or `evaluate` is | "gives what its cases say" |
| `cpp` gives something else than `evaluate` or a case, or does not compile | `cpp.test.ts`, with the options, the types and the row |
| it takes vectors of different lengths, or a class of type that no case shows | "has all its parts" |
| it is not in the list, or the page is stale | "there is one list", "the page has what the definitions say" |
| another file names it | "no other file names an element" |
| **not found**: the same mistake in `evaluate` and in `cpp` that no case shows, a missing rule on units, and a wrong help text | the review |

## 10. For the generator (#449)

- **Each definition has its C++17** in `cpp`. Without memory it is one expression that has just the type of the result. With memory it is the fields, their start, and the lines of a step. A unit delay also has lines for the end of the step. They need `<cstdint>` and `<cmath>`.
- **Give each result a name**, constants too: an expression may write a value more than once. A literal in place gives the same value, but GCC with `-Wextra` warns of some, for example an unsigned value `>= 0U`. So a comparison with a written value has `own` in its `cpp`: give that value a name of its own in the type of port 1, and hand the name to `expression`.
- **An enumeration** is `types::<name>` in the C++, and a written value of it `types::<name>::<value>`.
- **Give each port a name of its own when one integer is led to two ports** of an element: `const std::int8_t v2 = v1;`. `v1 == v1` on integers does not compile with `-Wall -Werror`, in comparisons, min and max, with GCC and Clang. With the second name it does. The script compiles it that way.
- **`node scripts/logicCpp.mjs`** compiles the C++ of every element and runs it, with `-fsanitize=undefined` and once more with `-O2`. It compares the cases, which are worked out by hand, and the evaluator for limits and random values. It takes a few seconds. Without a compiler it says that it compared nothing. With `--require` it then fails: use that in CI.
- **Integers** are computed in an unsigned type of 32 or 64 bits, because a signed overflow is undefined behaviour, and `uint16_t` times `uint16_t` is computed as `int`. The way back to a signed type keeps the low bits: a rule from C++20 on, and before that a promise of GCC, Clang and MSVC.
- **Floating point** needs strict IEEE 754: no `-ffast-math`, and no joining of a multiplication and an addition into one operation (`-ffp-contract=off`). GCC on arm64 joins them without this flag, over several statements and with `-std=c++17` too: then `a * 0.1 - b > 0` gives true where b is just a × 0.1 and the evaluator gives false. The script looks at one element at a time, so it cannot find this. Rule 29 rounds after each operation, so `FLT_EVAL_METHOD` has to be 0.
- The sign of a zero can differ between the evaluator and the C++ in min and max. No element can tell 0 from −0.
- **A whole diagram** is one class. `step` has one variable for each element, named by the element, by the out port that it feeds, or by its kind and number, with a comment that has its ID. Vectors are loops with fixed bounds, also one port of a gate with a vector: the definition says the loop in `cpp.loop`. A gate with more than 64 ports uses the same loop over its ports, in groups of 64, as clang cannot compile one line with 20,000 of them. What delayed elements keep is written after all others. The header declares the fields of the memory with their start, and `init` gives each the same start again.
- **Each `.cpp` file** refuses `-ffast-math`, and with GCC `-fassociative-math`, with `#error`. For clang a pragma keeps the order of a sum. Nothing in a file finds `-fno-honor-nans` of clang, with which a comparison with a NaN is wrong, so the team must not pass it. The file also switches the joining of operations off by a pragma, which GCC and clang follow. Clang built with `-ffp-contract=fast` ignores it, and no line in a file can find that out. So the build passes `-ffp-contract=off`, as `BUILD.bazel` does.
- `test/blocks/generate/logic.test.ts` compiles all traces and 500 random diagrams of 200 steps into one program. With `LOGIC_CPP_ALL=1 GXX=g++-16` it does so with both compilers, as C++17 and C++20.
- The traces in `test/fixtures/blocks/traces/logic/` are there to be run against the C++ as well. `test/blocks/logic/diagrams.ts` has the diagram of each.

## 11. The elements one by one

Written from the definitions. The tables are the cases, which are worked out by hand and tested against the evaluator and the compiled C++. 0 is false, 1 is true. A value of the enumeration `Mode` is its number: `Standby` 0, `Active` 1, `Failed` 4.

<!-- entries of the elements: written by node scripts/writeLogicPage.mjs -->

### AND

True when all values are true.

Formula: a AND b

**Limits.** With one port, a vector gives one value for all of it. With several ports, a vector gives a vector: place by place.

**Two ports.**

| port 1: boolean | port 2: boolean | gives: boolean |
|---|---|---|
| 0 | 0 | 0 |
| 0 | 1 | 0 |
| 1 | 0 | 0 |
| 1 | 1 | 1 |

**One port with one value.**

| port 1: boolean | gives: boolean |
|---|---|
| 0 | 0 |
| 1 | 1 |

**Three ports.**

| port 1: boolean | port 2: boolean | port 3: boolean | gives: boolean |
|---|---|---|---|
| 0 | 0 | 0 | 0 |
| 0 | 0 | 1 | 0 |
| 0 | 1 | 0 | 0 |
| 0 | 1 | 1 | 0 |
| 1 | 0 | 0 | 0 |
| 1 | 0 | 1 | 0 |
| 1 | 1 | 0 | 0 |
| 1 | 1 | 1 | 1 |

**Eight ports: 0 to 8 true values, then some at other places.**

| port 1: boolean | port 2: boolean | port 3: boolean | port 4: boolean | port 5: boolean | port 6: boolean | port 7: boolean | port 8: boolean | gives: boolean |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
| 0 | 1 | 0 | 1 | 0 | 1 | 0 | 1 | 0 |
| 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 | 0 |

**One port with a vector: one value for all of it.**

| port 1: boolean[3] | gives: boolean |
|---|---|
| [0,0,0] | 0 |
| [0,0,1] | 0 |
| [0,1,0] | 0 |
| [0,1,1] | 0 |
| [1,0,0] | 0 |
| [1,0,1] | 0 |
| [1,1,0] | 0 |
| [1,1,1] | 1 |

**A vector and a value: the value goes with each place.**

| port 1: boolean[3] | port 2: boolean | gives: boolean[3] |
|---|---|---|
| [0,0,1] | 0 | [0,0,0] |
| [0,0,1] | 1 | [0,0,1] |
| [1,1,1] | 0 | [0,0,0] |
| [1,1,1] | 1 | [1,1,1] |

**Two vectors: place by place.**

| port 1: boolean[4] | port 2: boolean[4] | gives: boolean[4] |
|---|---|---|
| [0,0,1,1] | [0,1,0,1] | [0,0,0,1] |
| [1,1,0,0] | [0,0,0,1] | [0,0,0,0] |

### OR

True when at least one value is true.

Formula: a OR b

**Limits.** With one port, a vector gives one value for all of it. With several ports, a vector gives a vector: place by place.

**Two ports.**

| port 1: boolean | port 2: boolean | gives: boolean |
|---|---|---|
| 0 | 0 | 0 |
| 0 | 1 | 1 |
| 1 | 0 | 1 |
| 1 | 1 | 1 |

**One port with one value.**

| port 1: boolean | gives: boolean |
|---|---|
| 0 | 0 |
| 1 | 1 |

**Three ports.**

| port 1: boolean | port 2: boolean | port 3: boolean | gives: boolean |
|---|---|---|---|
| 0 | 0 | 0 | 0 |
| 0 | 0 | 1 | 1 |
| 0 | 1 | 0 | 1 |
| 0 | 1 | 1 | 1 |
| 1 | 0 | 0 | 1 |
| 1 | 0 | 1 | 1 |
| 1 | 1 | 0 | 1 |
| 1 | 1 | 1 | 1 |

**Eight ports: 0 to 8 true values, then some at other places.**

| port 1: boolean | port 2: boolean | port 3: boolean | port 4: boolean | port 5: boolean | port 6: boolean | port 7: boolean | port 8: boolean | gives: boolean |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 |
| 0 | 1 | 0 | 1 | 0 | 1 | 0 | 1 | 1 |
| 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 | 1 |

**One port with a vector: one value for all of it.**

| port 1: boolean[3] | gives: boolean |
|---|---|
| [0,0,0] | 0 |
| [0,0,1] | 1 |
| [0,1,0] | 1 |
| [0,1,1] | 1 |
| [1,0,0] | 1 |
| [1,0,1] | 1 |
| [1,1,0] | 1 |
| [1,1,1] | 1 |

**A vector and a value: the value goes with each place.**

| port 1: boolean[3] | port 2: boolean | gives: boolean[3] |
|---|---|---|
| [0,0,1] | 0 | [0,0,1] |
| [0,0,1] | 1 | [1,1,1] |
| [1,1,1] | 0 | [1,1,1] |
| [1,1,1] | 1 | [1,1,1] |

**Two vectors: place by place.**

| port 1: boolean[4] | port 2: boolean[4] | gives: boolean[4] |
|---|---|---|
| [0,0,1,1] | [0,1,0,1] | [0,1,1,1] |
| [1,1,0,0] | [0,0,0,1] | [1,1,0,1] |

### XOR

True when an odd number of values are true. So three true values give true.

Formula: a XOR b

**Limits.** With one port, a vector gives one value for all of it. With several ports, a vector gives a vector: place by place.

**Two ports.**

| port 1: boolean | port 2: boolean | gives: boolean |
|---|---|---|
| 0 | 0 | 0 |
| 0 | 1 | 1 |
| 1 | 0 | 1 |
| 1 | 1 | 0 |

**One port with one value.**

| port 1: boolean | gives: boolean |
|---|---|
| 0 | 0 |
| 1 | 1 |

**Three ports.**

| port 1: boolean | port 2: boolean | port 3: boolean | gives: boolean |
|---|---|---|---|
| 0 | 0 | 0 | 0 |
| 0 | 0 | 1 | 1 |
| 0 | 1 | 0 | 1 |
| 0 | 1 | 1 | 0 |
| 1 | 0 | 0 | 1 |
| 1 | 0 | 1 | 0 |
| 1 | 1 | 0 | 0 |
| 1 | 1 | 1 | 1 |

**Eight ports: 0 to 8 true values, then some at other places.**

| port 1: boolean | port 2: boolean | port 3: boolean | port 4: boolean | port 5: boolean | port 6: boolean | port 7: boolean | port 8: boolean | gives: boolean |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 |
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 |
| 0 | 1 | 0 | 1 | 0 | 1 | 0 | 1 | 0 |
| 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 | 1 |

**One port with a vector: one value for all of it.**

| port 1: boolean[3] | gives: boolean |
|---|---|
| [0,0,0] | 0 |
| [0,0,1] | 1 |
| [0,1,0] | 1 |
| [0,1,1] | 0 |
| [1,0,0] | 1 |
| [1,0,1] | 0 |
| [1,1,0] | 0 |
| [1,1,1] | 1 |

**One port with a vector of eight.**

| port 1: boolean[8] | gives: boolean |
|---|---|
| [0,0,0,0,0,0,0,0] | 0 |
| [1,0,0,0,0,0,0,0] | 1 |
| [1,1,0,0,0,0,0,0] | 0 |
| [1,1,1,0,0,0,0,0] | 1 |
| [1,1,1,1,0,0,0,0] | 0 |
| [1,1,1,1,1,0,0,0] | 1 |
| [1,1,1,1,1,1,0,0] | 0 |
| [1,1,1,1,1,1,1,0] | 1 |
| [1,1,1,1,1,1,1,1] | 0 |
| [0,0,0,0,0,0,0,1] | 1 |
| [0,1,0,1,0,1,0,1] | 0 |
| [0,1,1,0,0,0,0,1] | 1 |

**A vector and a value: the value goes with each place.**

| port 1: boolean[3] | port 2: boolean | gives: boolean[3] |
|---|---|---|
| [0,0,1] | 0 | [0,0,1] |
| [0,0,1] | 1 | [1,1,0] |
| [1,1,1] | 0 | [1,1,1] |
| [1,1,1] | 1 | [0,0,0] |

**Two vectors: place by place.**

| port 1: boolean[4] | port 2: boolean[4] | gives: boolean[4] |
|---|---|---|
| [0,0,1,1] | [0,1,0,1] | [0,1,1,0] |
| [1,1,0,0] | [0,0,0,1] | [1,1,0,1] |

### NAND

True when at least one value is false. It is the opposite of AND.

Formula: NOT (a AND b)

**Limits.** With one port, a vector gives one value for all of it. With several ports, a vector gives a vector: place by place.

**Two ports.**

| port 1: boolean | port 2: boolean | gives: boolean |
|---|---|---|
| 0 | 0 | 1 |
| 0 | 1 | 1 |
| 1 | 0 | 1 |
| 1 | 1 | 0 |

**One port with one value.**

| port 1: boolean | gives: boolean |
|---|---|
| 0 | 1 |
| 1 | 0 |

**Three ports.**

| port 1: boolean | port 2: boolean | port 3: boolean | gives: boolean |
|---|---|---|---|
| 0 | 0 | 0 | 1 |
| 0 | 0 | 1 | 1 |
| 0 | 1 | 0 | 1 |
| 0 | 1 | 1 | 1 |
| 1 | 0 | 0 | 1 |
| 1 | 0 | 1 | 1 |
| 1 | 1 | 0 | 1 |
| 1 | 1 | 1 | 0 |

**Eight ports: 0 to 8 true values, then some at other places.**

| port 1: boolean | port 2: boolean | port 3: boolean | port 4: boolean | port 5: boolean | port 6: boolean | port 7: boolean | port 8: boolean | gives: boolean |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 |
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 |
| 0 | 1 | 0 | 1 | 0 | 1 | 0 | 1 | 1 |
| 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 | 1 |

**One port with a vector: one value for all of it.**

| port 1: boolean[3] | gives: boolean |
|---|---|
| [0,0,0] | 1 |
| [0,0,1] | 1 |
| [0,1,0] | 1 |
| [0,1,1] | 1 |
| [1,0,0] | 1 |
| [1,0,1] | 1 |
| [1,1,0] | 1 |
| [1,1,1] | 0 |

**A vector and a value: the value goes with each place.**

| port 1: boolean[3] | port 2: boolean | gives: boolean[3] |
|---|---|---|
| [0,0,1] | 1 | [1,1,0] |
| [0,0,1] | 0 | [1,1,1] |
| [1,1,1] | 1 | [0,0,0] |
| [0,0,0] | 0 | [1,1,1] |

**Two vectors: place by place.**

| port 1: boolean[4] | port 2: boolean[4] | gives: boolean[4] |
|---|---|---|
| [0,0,1,1] | [0,1,0,1] | [1,1,1,0] |

### NOR

True when no value is true. It is the opposite of OR.

Formula: NOT (a OR b)

**Limits.** With one port, a vector gives one value for all of it. With several ports, a vector gives a vector: place by place.

**Two ports.**

| port 1: boolean | port 2: boolean | gives: boolean |
|---|---|---|
| 0 | 0 | 1 |
| 0 | 1 | 0 |
| 1 | 0 | 0 |
| 1 | 1 | 0 |

**One port with one value.**

| port 1: boolean | gives: boolean |
|---|---|
| 0 | 1 |
| 1 | 0 |

**Three ports.**

| port 1: boolean | port 2: boolean | port 3: boolean | gives: boolean |
|---|---|---|---|
| 0 | 0 | 0 | 1 |
| 0 | 0 | 1 | 0 |
| 0 | 1 | 0 | 0 |
| 0 | 1 | 1 | 0 |
| 1 | 0 | 0 | 0 |
| 1 | 0 | 1 | 0 |
| 1 | 1 | 0 | 0 |
| 1 | 1 | 1 | 0 |

**Eight ports: 0 to 8 true values, then some at other places.**

| port 1: boolean | port 2: boolean | port 3: boolean | port 4: boolean | port 5: boolean | port 6: boolean | port 7: boolean | port 8: boolean | gives: boolean |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 |
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
| 0 | 1 | 0 | 1 | 0 | 1 | 0 | 1 | 0 |
| 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 | 0 |

**One port with a vector: one value for all of it.**

| port 1: boolean[3] | gives: boolean |
|---|---|
| [0,0,0] | 1 |
| [0,0,1] | 0 |
| [0,1,0] | 0 |
| [0,1,1] | 0 |
| [1,0,0] | 0 |
| [1,0,1] | 0 |
| [1,1,0] | 0 |
| [1,1,1] | 0 |

**A vector and a value: the value goes with each place.**

| port 1: boolean[3] | port 2: boolean | gives: boolean[3] |
|---|---|---|
| [0,0,1] | 1 | [0,0,0] |
| [0,0,1] | 0 | [1,1,0] |
| [1,1,1] | 1 | [0,0,0] |
| [0,0,0] | 0 | [1,1,1] |

**Two vectors: place by place.**

| port 1: boolean[4] | port 2: boolean[4] | gives: boolean[4] |
|---|---|---|
| [0,0,1,1] | [0,1,0,1] | [1,0,0,0] |

### NXOR

True when an even number of values are true, and none is even too. It is the opposite of XOR, and does not ask whether all values are equal.

Formula: NOT (a XOR b)

**Limits.** With one port, a vector gives one value for all of it. With several ports, a vector gives a vector: place by place.

**Two ports.**

| port 1: boolean | port 2: boolean | gives: boolean |
|---|---|---|
| 0 | 0 | 1 |
| 0 | 1 | 0 |
| 1 | 0 | 0 |
| 1 | 1 | 1 |

**One port with one value.**

| port 1: boolean | gives: boolean |
|---|---|
| 0 | 1 |
| 1 | 0 |

**Three ports.**

| port 1: boolean | port 2: boolean | port 3: boolean | gives: boolean |
|---|---|---|---|
| 0 | 0 | 0 | 1 |
| 0 | 0 | 1 | 0 |
| 0 | 1 | 0 | 0 |
| 0 | 1 | 1 | 1 |
| 1 | 0 | 0 | 0 |
| 1 | 0 | 1 | 1 |
| 1 | 1 | 0 | 1 |
| 1 | 1 | 1 | 0 |

**Eight ports: 0 to 8 true values, then some at other places.**

| port 1: boolean | port 2: boolean | port 3: boolean | port 4: boolean | port 5: boolean | port 6: boolean | port 7: boolean | port 8: boolean | gives: boolean |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 | 0 |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
| 0 | 1 | 0 | 1 | 0 | 1 | 0 | 1 | 1 |
| 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 | 0 |

**One port with a vector: one value for all of it.**

| port 1: boolean[3] | gives: boolean |
|---|---|
| [0,0,0] | 1 |
| [0,0,1] | 0 |
| [0,1,0] | 0 |
| [0,1,1] | 1 |
| [1,0,0] | 0 |
| [1,0,1] | 1 |
| [1,1,0] | 1 |
| [1,1,1] | 0 |

**A vector and a value: the value goes with each place.**

| port 1: boolean[3] | port 2: boolean | gives: boolean[3] |
|---|---|---|
| [0,0,1] | 1 | [0,0,1] |
| [0,0,1] | 0 | [1,1,0] |
| [1,1,1] | 1 | [1,1,1] |
| [0,0,0] | 0 | [1,1,1] |

**Two vectors: place by place.**

| port 1: boolean[4] | port 2: boolean[4] | gives: boolean[4] |
|---|---|---|
| [0,0,1,1] | [0,1,0,1] | [1,0,0,1] |

### NOT

The opposite of the value.

Formula: NOT a

**Limits.** It always has one port. A vector gives a vector of the same length, and never one value for all of it.

**One value.**

| port 1: boolean | gives: boolean |
|---|---|
| 0 | 1 |
| 1 | 0 |

**A vector.**

| port 1: boolean[3] | gives: boolean[3] |
|---|---|
| [0,0,0] | [1,1,1] |
| [1,0,1] | [0,1,0] |
| [1,1,1] | [0,0,0] |

### Comparison: `compare`

Port 1 compared with port 2, or with a value that is written in the element. Both have the same type and unit. Two enumerations can only be equal or not equal.

Formula: a == b, a != b, a < b, a <= b, a > b, a >= b. With a tolerance: |a − b| ≤ tolerance for ==, and the opposite for !=

**Limits.** It is exact: in float64, 0.1 + 0.2 is not equal to 0.3. With a NaN only != is true. So abs(a - b) > limit does not report a sensor that gives NaN. To find a NaN, compare the value with itself: a != a is true only for a NaN. Integers wrap around before they are compared: in int8, 100 - (-100) gives -56. Use a wider type.

**Values of float64.**

| port 1: float64 | port 2: float64 | Comparison: == | Comparison: != | Comparison: < | Comparison: <= | Comparison: > | Comparison: >= |
|---|---|---|---|---|---|---|---|
| 1 | 2 | 0 | 1 | 1 | 1 | 0 | 0 |
| 2 | 2 | 1 | 0 | 0 | 1 | 0 | 1 |
| 3 | 2 | 0 | 1 | 0 | 0 | 1 | 1 |
| 0.30000000000000004 | 0.3 | 0 | 1 | 0 | 0 | 1 | 1 |
| -0 | 0 | 1 | 0 | 0 | 1 | 0 | 1 |
| inf | inf | 1 | 0 | 0 | 1 | 0 | 1 |
| -inf | inf | 0 | 1 | 1 | 1 | 0 | 0 |

**With a NaN.**

| port 1: float64 | port 2: float64 | Comparison: == | Comparison: != | Comparison: < | Comparison: <= | Comparison: > | Comparison: >= |
|---|---|---|---|---|---|---|---|
| nan | 1 | 0 | 1 | 0 | 0 | 0 | 0 |
| 1 | nan | 0 | 1 | 0 | 0 | 0 | 0 |
| nan | nan | 0 | 1 | 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 0 | 0 | 1 | 0 | 1 |

**Values of float32.**

| port 1: float32 | port 2: float32 | Comparison: == | Comparison: != | Comparison: < | Comparison: <= | Comparison: > | Comparison: >= |
|---|---|---|---|---|---|---|---|
| 16777217 | 16777216 | 1 | 0 | 0 | 1 | 0 | 1 |
| 0.1 | 0.2 | 0 | 1 | 1 | 1 | 0 | 0 |
| 0.2 | 0.1 | 0 | 1 | 0 | 0 | 1 | 1 |

**At the limits of int16.**

| port 1: int16 | port 2: int16 | Comparison: == | Comparison: != | Comparison: < | Comparison: <= | Comparison: > | Comparison: >= |
|---|---|---|---|---|---|---|---|
| -32768 | 32767 | 0 | 1 | 1 | 1 | 0 | 0 |
| 32767 | 32767 | 1 | 0 | 0 | 1 | 0 | 1 |
| 32767 | -32768 | 0 | 1 | 0 | 0 | 1 | 1 |

**At the limit of uint64.**

| port 1: uint64 | port 2: uint64 | Comparison: == | Comparison: != | Comparison: < | Comparison: <= | Comparison: > | Comparison: >= |
|---|---|---|---|---|---|---|---|
| 18446744073709551614 | 18446744073709551615 | 0 | 1 | 1 | 1 | 0 | 0 |
| 18446744073709551615 | 18446744073709551615 | 1 | 0 | 0 | 1 | 0 | 1 |
| 18446744073709551615 | 18446744073709551614 | 0 | 1 | 0 | 0 | 1 | 1 |

**With a value that is written in it.** Compare with: 50.

| port 1: float64 | Comparison: == | Comparison: != | Comparison: < | Comparison: <= | Comparison: > | Comparison: >= |
|---|---|---|---|---|---|---|
| 49.9 | 0 | 1 | 1 | 1 | 0 | 0 |
| 50 | 1 | 0 | 0 | 1 | 0 | 1 |
| 50.1 | 0 | 1 | 0 | 0 | 1 | 1 |
| nan | 0 | 1 | 0 | 0 | 0 | 0 |

**A written value is rounded to the type.** Compare with: 0.1.

| port 1: float32 | Comparison: == | Comparison: != | Comparison: < | Comparison: <= | Comparison: > | Comparison: >= |
|---|---|---|---|---|---|---|
| 0.1 | 1 | 0 | 0 | 1 | 0 | 1 |
| 0.10000000149011612 | 1 | 0 | 0 | 1 | 0 | 1 |
| 0.10000000894069672 | 0 | 1 | 0 | 0 | 1 | 1 |

**An unsigned type and 0.** Compare with: 0.

| port 1: uint8 | Comparison: == | Comparison: != | Comparison: < | Comparison: <= | Comparison: > | Comparison: >= |
|---|---|---|---|---|---|---|
| 0 | 1 | 0 | 0 | 1 | 0 | 1 |
| 1 | 0 | 1 | 0 | 0 | 1 | 1 |

**A large written value.** Compare with: 18446744073709551615.

| port 1: uint64 | Comparison: == | Comparison: != | Comparison: < | Comparison: <= | Comparison: > | Comparison: >= |
|---|---|---|---|---|---|---|
| 18446744073709551614 | 0 | 1 | 1 | 1 | 0 | 0 |
| 18446744073709551615 | 1 | 0 | 0 | 1 | 0 | 1 |

**A vector and a limit: the limit is used for each place.** Comparison: >.

| port 1: float64[3] | port 2: float64 | gives: boolean[3] |
|---|---|---|
| [1,2,3] | 2 | [0,0,1] |
| [1,2,2] | 2 | [0,0,0] |

**A vector and one written value.** Comparison: >, Compare with: 2.

| port 1: float64[3] | gives: boolean[3] |
|---|---|
| [1,2,3] | [0,0,1] |

**A vector and a written value for each place.** Comparison: >=, Compare with: [1, 2, 3].

| port 1: int8[3] | gives: boolean[3] |
|---|---|
| [0,0,0] | [0,0,0] |
| [2,2,2] | [1,1,0] |
| [3,3,3] | [1,1,1] |

**A tolerance of 0.5.** Tolerance: 0.5.

| port 1: float64 | port 2: float64 | Comparison: == | Comparison: != |
|---|---|---|---|
| 1 | 1 | 1 | 0 |
| 1 | 1.5 | 1 | 0 |
| 1.5 | 1 | 1 | 0 |
| 1 | 1.5000001 | 0 | 1 |
| 1.5000001 | 1 | 0 | 1 |
| inf | inf | 1 | 0 |
| inf | -inf | 0 | 1 |
| inf | 1 | 0 | 1 |
| nan | 1 | 0 | 1 |
| nan | nan | 0 | 1 |

**A tolerance is rounded to the type.** Tolerance: 0.1.

| port 1: float32 | port 2: float32 | Comparison: == | Comparison: != |
|---|---|---|---|
| 0.1 | 0 | 1 | 0 |
| 9 | 0 | 0 | 1 |
| 1 | -2.9802322387695312e-8 | 0 | 1 |
| 1.0000001192092896 | 0 | 0 | 1 |

**The difference is rounded to the type.** Tolerance: 1.

| port 1: float32 | port 2: float32 | Comparison: == | Comparison: != |
|---|---|---|---|
| 0.1 | 0 | 1 | 0 |
| 9 | 0 | 0 | 1 |
| 1 | -2.9802322387695312e-8 | 1 | 0 |
| 1.0000001192092896 | 0 | 0 | 1 |

**A written value with a tolerance of 0.5.** Tolerance: 0.5, Compare with: 10.

| port 1: float64 | Comparison: == | Comparison: != |
|---|---|---|
| 9.5 | 1 | 0 |
| 10.5 | 1 | 0 |
| 10.6 | 0 | 1 |
| nan | 0 | 1 |

**Two enumerations. No value has the number 7.**

| port 1: Mode | port 2: Mode | Comparison: == | Comparison: != |
|---|---|---|---|
| 1 | 1 | 1 | 0 |
| 1 | 4 | 0 | 1 |
| 7 | 7 | 1 | 0 |
| 7 | 0 | 0 | 1 |

**An enumeration and the value Active.** Compare with: Active.

| port 1: Mode | Comparison: == | Comparison: != |
|---|---|---|
| 0 | 0 | 1 |
| 1 | 1 | 0 |
| 4 | 0 | 1 |
| 7 | 0 | 1 |

### Select: `select`

Port 2 when port 1 is true, and port 3 when it is false. Ports 2 and 3 have the same type and unit. They can be numbers, booleans or enumerations.

Formula: choice ? a : b

**Limits.** A NaN is handed on like any other value.

**Booleans.**

| choice: boolean | when true: boolean | when false: boolean | gives: boolean |
|---|---|---|---|
| 0 | 0 | 0 | 0 |
| 0 | 0 | 1 | 1 |
| 0 | 1 | 0 | 0 |
| 0 | 1 | 1 | 1 |
| 1 | 0 | 0 | 0 |
| 1 | 0 | 1 | 0 |
| 1 | 1 | 0 | 1 |
| 1 | 1 | 1 | 1 |

**Numbers.**

| choice: boolean | when true: float64 | when false: float64 | gives: float64 |
|---|---|---|---|
| 1 | 1.5 | 2 | 1.5 |
| 0 | 1.5 | 2 | 2 |
| 1 | nan | 2 | nan |
| 0 | nan | 2 | 2 |

**A vector: each place has its own choice, and port 3 one value for all places.**

| choice: boolean[3] | when true: int8[3] | when false: int8 | gives: int8[3] |
|---|---|---|---|
| [1,0,1] | [1,2,3] | 9 | [1,9,3] |
| [0,0,0] | [1,2,3] | 9 | [9,9,9] |

**An enumeration.**

| choice: boolean | when true: Mode | when false: Mode | gives: Mode |
|---|---|---|---|
| 1 | 1 | 4 | 1 |
| 0 | 1 | 4 | 4 |

### Constant: `constant`

Its value, the same at every step. It can be a number, true or false, a value of an enumeration, or a vector of them.

**Limits.** A value that the type cannot hold is refused, and so is one that is not finite. A float32 takes the nearest value. Where no value is set, it is 0 or false.

**A boolean.** Value: true.

| gives: boolean |
|---|
| 1 |
| 1 |

**The float32 nearest to 0.1.** Value: 0.1.

| gives: float32 |
|---|
| 0.10000000149011612 |

**The smallest int64.** Value: -9223372036854775808.

| gives: int64 |
|---|
| -9223372036854775808 |

**A vector with a value for each place.** Value: [1, 2, 3].

| gives: int8[3] |
|---|
| [1,2,3] |

**A vector with one value for all places.** Value: 7.

| gives: int8[3] |
|---|
| [7,7,7] |

**Values of an enumeration.** Value: [Active, Failed].

| gives: Mode[2] |
|---|
| [1,4] |

**No value is set.**

| gives: float64 |
|---|
| 0 |

### Latch: `latch`

True from set until reset. An option says which of the two wins when both are true. Without it, reset wins.

**Limits.** Before the first step it is false, or what the option says. The result is that of the same step.

**Every row, from both states.**

| Step | set: boolean | reset: boolean | When both are true: reset | When both are true: set |
|---|---|---|---|---|
| 1 | 0 | 0 | 0 | 0 |
| 2 | 0 | 1 | 0 | 0 |
| 3 | 1 | 1 | 0 | 1 |
| 4 | 0 | 0 | 0 | 1 |
| 5 | 1 | 0 | 1 | 1 |
| 6 | 0 | 0 | 1 | 1 |
| 7 | 1 | 1 | 0 | 1 |
| 8 | 0 | 1 | 0 | 0 |
| 9 | 1 | 0 | 1 | 1 |
| 10 | 1 | 0 | 1 | 1 |

**The value before the first step.**

| Step | set: boolean | reset: boolean | Before the first step: true | Before the first step: false |
|---|---|---|---|---|
| 1 | 0 | 0 | 1 | 0 |
| 2 | 0 | 1 | 0 | 0 |
| 3 | 1 | 1 | 0 | 0 |
| 4 | 0 | 0 | 0 | 0 |
| 5 | 1 | 0 | 1 | 1 |
| 6 | 0 | 0 | 1 | 1 |
| 7 | 1 | 1 | 0 | 0 |
| 8 | 0 | 1 | 0 | 0 |
| 9 | 1 | 0 | 1 | 1 |
| 10 | 1 | 0 | 1 | 1 |

**A vector: each place by itself, with one reset for all.**

| Step | set: boolean[3] | reset: boolean | gives: boolean[3] |
|---|---|---|---|
| 1 | [0,1,0] | 0 | [0,1,0] |
| 2 | [1,0,0] | 0 | [1,1,0] |
| 3 | [0,0,1] | 1 | [0,0,0] |
| 4 | [0,0,0] | 0 | [0,0,0] |

### Edge detect: `edge`

True at the step at which the value changes: from false to true, from true to false, or both.

**Limits.** The first step gives false, also when the value is true: there is no step before it.

**The first value is true.**

| Step | port 1: boolean | Which change: rising | Which change: falling | Which change: both |
|---|---|---|---|---|
| 1 | 1 | 0 | 0 | 0 |
| 2 | 1 | 0 | 0 | 0 |
| 3 | 0 | 0 | 1 | 1 |
| 4 | 0 | 0 | 0 | 0 |
| 5 | 1 | 1 | 0 | 1 |

**A vector: each place by itself.** Which change: both.

| Step | port 1: boolean[2] | gives: boolean[2] |
|---|---|---|
| 1 | [0,1] | [0,0] |
| 2 | [1,1] | [1,0] |
| 3 | [1,0] | [0,1] |

### On delay: `on-delay`

True when the value has been true for the whole time. False at once when the value is false, and then the time begins again.

**Limits.** At the step of the change no time has passed: 2 s at 0.01 s are over 200 steps later. A time is rounded up to whole steps, and is never early. 0 s change nothing. The block needs a rate.

**2 s are 4 steps of 0.5 s. A change just before the time is over begins it again.** Time: 2 s. One step is 0.5 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 0 | 0 |
| 2 | 1 | 0 |
| 3 | 1 | 0 |
| 4 | 1 | 0 |
| 5 | 1 | 0 |
| 6 | 0 | 0 |
| 7 | 1 | 0 |
| 8 | 1 | 0 |
| 9 | 1 | 0 |
| 10 | 1 | 0 |
| 11 | 1 | 1 |
| 12 | 1 | 1 |
| 13 | 0 | 0 |
| 14 | 0 | 0 |
| 15 | 0 | 0 |
| 16 | 0 | 0 |
| 17 | 1 | 0 |
| 18 | 0 | 0 |
| 19 | 0 | 0 |
| 20 | 0 | 0 |
| 21 | 0 | 0 |
| 22 | 0 | 0 |
| 23 | 0 | 0 |

**1 s is 3.33 steps of 0.3 s, so it takes 4.** Time: 1 s. One step is 0.3 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 1 | 0 |
| 2 | 1 | 0 |
| 3 | 1 | 0 |
| 4 | 1 | 0 |
| 5 | 1 | 1 |
| 6 | 0 | 0 |
| 7 | 0 | 0 |
| 8 | 0 | 0 |
| 9 | 0 | 0 |
| 10 | 0 | 0 |

**0.5 s is 1 step of 0.5 s: one value alone is not enough.** Time: 0.5 s. One step is 0.5 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 0 | 0 |
| 2 | 1 | 0 |
| 3 | 0 | 0 |
| 4 | 1 | 0 |
| 5 | 1 | 1 |
| 6 | 0 | 0 |
| 7 | 0 | 0 |

**A time of 0 s changes nothing.** Time: 0 s. One step is 0.5 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 0 | 0 |
| 2 | 1 | 1 |
| 3 | 0 | 0 |

**A vector: each place has a time of its own. 1 s is 2 steps.** Time: 1 s. One step is 0.5 s.

| Step | port 1: boolean[2] | gives: boolean[2] |
|---|---|---|
| 1 | [1,0] | [0,0] |
| 2 | [1,1] | [0,0] |
| 3 | [1,1] | [1,0] |
| 4 | [0,1] | [0,1] |
| 5 | [0,0] | [0,0] |
| 6 | [0,0] | [0,0] |
| 7 | [0,0] | [0,0] |

**20 ms are 2 steps of 0.01 s.** Time: 20 ms. One step is 0.01 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 1 | 0 |
| 2 | 1 | 0 |
| 3 | 1 | 1 |
| 4 | 0 | 0 |

**A time that is tiny against the step still takes one step.** Time: 1e-12 s. One step is 1 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 0 | 0 |
| 2 | 1 | 0 |
| 3 | 1 | 1 |
| 4 | 0 | 0 |
| 5 | 0 | 0 |

### Off delay: `off-delay`

False when the value has been false for the whole time. True at once when the value is true, and then the time begins again.

**Limits.** At the step of the change no time has passed: 2 s at 0.01 s are over 200 steps later. A time is rounded up to whole steps, and is never early. 0 s change nothing. Before something true has come, it is false. The block needs a rate.

**2 s are 4 steps of 0.5 s. A change just before the time is over begins it again.** Time: 2 s. One step is 0.5 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 0 | 0 |
| 2 | 1 | 1 |
| 3 | 1 | 1 |
| 4 | 1 | 1 |
| 5 | 1 | 1 |
| 6 | 0 | 1 |
| 7 | 1 | 1 |
| 8 | 1 | 1 |
| 9 | 1 | 1 |
| 10 | 1 | 1 |
| 11 | 1 | 1 |
| 12 | 1 | 1 |
| 13 | 0 | 1 |
| 14 | 0 | 1 |
| 15 | 0 | 1 |
| 16 | 0 | 1 |
| 17 | 1 | 1 |
| 18 | 0 | 1 |
| 19 | 0 | 1 |
| 20 | 0 | 1 |
| 21 | 0 | 1 |
| 22 | 0 | 0 |
| 23 | 0 | 0 |

**1 s is 3.33 steps of 0.3 s, so it takes 4.** Time: 1 s. One step is 0.3 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 1 | 1 |
| 2 | 1 | 1 |
| 3 | 1 | 1 |
| 4 | 1 | 1 |
| 5 | 1 | 1 |
| 6 | 0 | 1 |
| 7 | 0 | 1 |
| 8 | 0 | 1 |
| 9 | 0 | 1 |
| 10 | 0 | 0 |

**0.5 s is 1 step of 0.5 s: one value alone is not enough.** Time: 0.5 s. One step is 0.5 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 0 | 0 |
| 2 | 1 | 1 |
| 3 | 0 | 1 |
| 4 | 1 | 1 |
| 5 | 1 | 1 |
| 6 | 0 | 1 |
| 7 | 0 | 0 |

**A time of 0 s changes nothing.** Time: 0 s. One step is 0.5 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 0 | 0 |
| 2 | 1 | 1 |
| 3 | 0 | 0 |

**A vector: each place has a time of its own. 1 s is 2 steps.** Time: 1 s. One step is 0.5 s.

| Step | port 1: boolean[2] | gives: boolean[2] |
|---|---|---|
| 1 | [1,0] | [1,0] |
| 2 | [1,1] | [1,1] |
| 3 | [1,1] | [1,1] |
| 4 | [0,1] | [1,1] |
| 5 | [0,0] | [1,1] |
| 6 | [0,0] | [0,1] |
| 7 | [0,0] | [0,0] |

**20 ms are 2 steps of 0.01 s.** Time: 20 ms. One step is 0.01 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 0 | 0 |
| 2 | 1 | 1 |
| 3 | 0 | 1 |
| 4 | 0 | 1 |
| 5 | 0 | 0 |

**A time that is tiny against the step still takes one step.** Time: 1e-12 s. One step is 1 s.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 0 | 0 |
| 2 | 1 | 1 |
| 3 | 1 | 1 |
| 4 | 0 | 1 |
| 5 | 0 | 0 |

### Unit delay: `unit-delay`

The value of the step before. A loop needs one. It states its type, length and unit, and what arrives has to be just that.

**Limits.** At the first step it gives its start value, for each place of a vector. Without a start value that is 0 or false.

**A boolean that begins with true.** Before the first step: true.

| Step | port 1: boolean | gives: boolean |
|---|---|---|
| 1 | 0 | 1 |
| 2 | 1 | 0 |
| 3 | 0 | 1 |
| 4 | 0 | 0 |

**A number that begins with 7.** Before the first step: 7.

| Step | port 1: int32 | gives: int32 |
|---|---|---|
| 1 | 7 | 7 |
| 2 | 7 | 7 |
| 3 | 8 | 7 |
| 4 | 8 | 8 |

**A vector: one start value, and then each place by itself.** Before the first step: 5.

| Step | port 1: int8[2] | gives: int8[2] |
|---|---|---|
| 1 | [1,2] | [5,5] |
| 2 | [3,-4] | [1,2] |
| 3 | [0,0] | [3,-4] |
| 4 | [9,9] | [0,0] |

**An enumeration that begins with Active.** Before the first step: Active.

| Step | port 1: Mode | gives: Mode |
|---|---|---|
| 1 | 4 | 1 |
| 2 | 0 | 4 |
| 3 | 0 | 0 |

**No start value is set.**

| Step | port 1: float64 | gives: float64 |
|---|---|---|
| 1 | 1.5 | 0 |
| 2 | nan | 1.5 |
| 3 | 2 | nan |

### Add: `add`

Port 1 + port 2. The result keeps the type and the unit.

Formula: a + b

**Limits.** A NaN that goes in gives a NaN, and a comparison with it is false, but for !=. Infinity plus minus infinity is a NaN. Integers wrap around: in int8, 100 + 100 gives -56. Use a wider type where a sum may be too large.

**Values of float64, also too large ones and a NaN.**

| port 1: float64 | port 2: float64 | gives: float64 |
|---|---|---|
| 1.5 | 2 | 3.5 |
| -4 | 1 | -3 |
| 0.1 | 0.2 | 0.30000000000000004 |
| 1.7e308 | 1.7e308 | inf |
| 1 | 2 | 3 |
| nan | 1 | nan |
| 1 | nan | nan |
| inf | 1 | inf |
| inf | -inf | nan |

**Each result is rounded to float32.**

| port 1: float32 | port 2: float32 | gives: float32 |
|---|---|---|
| 1.5 | 2 | 3.5 |
| 16777216 | 1 | 16777216 |
| 3.4028234663852886e38 | 3.4028234663852886e38 | inf |

**Integers with a sign wrap around.**

| port 1: int8 | port 2: int8 | gives: int8 |
|---|---|---|
| 5 | -3 | 2 |
| 100 | 100 | -56 |
| -128 | 1 | -127 |

**Integers without a sign wrap around.**

| port 1: uint8 | port 2: uint8 | gives: uint8 |
|---|---|---|
| 5 | 3 | 8 |
| 3 | 5 | 8 |
| 200 | 100 | 44 |

**At the limits of int16.**

| port 1: int16 | port 2: int16 | gives: int16 |
|---|---|---|
| 32767 | 1 | -32768 |
| -32768 | -1 | 32767 |

**At the limits of int32.**

| port 1: int32 | port 2: int32 | gives: int32 |
|---|---|---|
| 2147483647 | 1 | -2147483648 |
| -2147483648 | -1 | 2147483647 |

**At the limits of int64.**

| port 1: int64 | port 2: int64 | gives: int64 |
|---|---|---|
| 9223372036854775807 | 1 | -9223372036854775808 |
| -9223372036854775808 | -1 | 9223372036854775807 |

**At the limits of uint16.**

| port 1: uint16 | port 2: uint16 | gives: uint16 |
|---|---|---|
| 65535 | 1 | 0 |
| 65535 | 65535 | 65534 |

**At the limits of uint32.**

| port 1: uint32 | port 2: uint32 | gives: uint32 |
|---|---|---|
| 4294967295 | 1 | 0 |
| 4294967295 | 4294967295 | 4294967294 |

**At the limits of uint64.**

| port 1: uint64 | port 2: uint64 | gives: uint64 |
|---|---|---|
| 18446744073709551615 | 1 | 0 |
| 18446744073709551615 | 18446744073709551615 | 18446744073709551614 |

### Subtract: `subtract`

Port 1 − port 2. The result keeps the type and the unit.

Formula: a − b

**Limits.** A NaN that goes in gives a NaN, and a comparison with it is false, but for !=. So abs(a - b) > limit does not report a sensor that gives NaN. To find a NaN, compare the value with itself: a != a. Integers wrap around: in int8, 100 - (-100) gives -56, whose size is not above a limit of 100. In an unsigned type 3 - 5 gives a very large number. Use a wider type. Infinity minus infinity is a NaN.

**Values of float64, also too large ones and a NaN.**

| port 1: float64 | port 2: float64 | gives: float64 |
|---|---|---|
| 1.5 | 2 | -0.5 |
| -4 | 1 | -5 |
| 0.1 | 0.2 | -0.1 |
| 1.7e308 | 1.7e308 | 0 |
| 1 | 2 | -1 |
| nan | 1 | nan |
| 1 | nan | nan |
| inf | 1 | inf |
| inf | inf | nan |
| -inf | inf | -inf |

**Each result is rounded to float32.**

| port 1: float32 | port 2: float32 | gives: float32 |
|---|---|---|
| 1.5 | 2 | -0.5 |
| 16777216 | 1 | 16777215 |
| 3.4028234663852886e38 | 3.4028234663852886e38 | 0 |

**Integers with a sign wrap around.**

| port 1: int8 | port 2: int8 | gives: int8 |
|---|---|---|
| 5 | -3 | 8 |
| 100 | 100 | 0 |
| -128 | 1 | 127 |

**Integers without a sign wrap around.**

| port 1: uint8 | port 2: uint8 | gives: uint8 |
|---|---|---|
| 5 | 3 | 2 |
| 3 | 5 | 254 |
| 200 | 100 | 100 |

**At the limits of int16.**

| port 1: int16 | port 2: int16 | gives: int16 |
|---|---|---|
| -32768 | 1 | 32767 |
| 32767 | -1 | -32768 |

**At the limits of int32.**

| port 1: int32 | port 2: int32 | gives: int32 |
|---|---|---|
| -2147483648 | 1 | 2147483647 |
| 2147483647 | -1 | -2147483648 |

**At the limits of int64.**

| port 1: int64 | port 2: int64 | gives: int64 |
|---|---|---|
| -9223372036854775808 | 1 | 9223372036854775807 |
| 9223372036854775807 | -1 | -9223372036854775808 |

**At the limits of uint16.**

| port 1: uint16 | port 2: uint16 | gives: uint16 |
|---|---|---|
| 0 | 1 | 65535 |
| 0 | 65535 | 1 |

**At the limits of uint32.**

| port 1: uint32 | port 2: uint32 | gives: uint32 |
|---|---|---|
| 0 | 1 | 4294967295 |
| 0 | 4294967295 | 1 |

**At the limits of uint64.**

| port 1: uint64 | port 2: uint64 | gives: uint64 |
|---|---|---|
| 0 | 1 | 18446744073709551615 |
| 0 | 18446744073709551615 | 1 |

**A vector and a value: the value goes with each place.**

| port 1: int16[3] | port 2: int16 | gives: int16[3] |
|---|---|---|
| [10,20,30] | 5 | [5,15,25] |

### Negate: `negate`

Port 1 with the other sign. The result keeps the type and the unit.

Formula: −a

**Limits.** A NaN that goes in gives a NaN, and a comparison with it is false, but for !=. Integers wrap around: in int8, the negative of -128 is -128 again. In uint8, that of 5 is 251.

**Values of float64, also infinite ones and a NaN.**

| port 1: float64 | gives: float64 |
|---|---|
| 1.5 | -1.5 |
| -4 | 4 |
| 0.1 | -0.1 |
| 1.7e308 | -1.7e308 |
| 1 | -1 |
| nan | nan |
| inf | -inf |

**Values of float32.**

| port 1: float32 | gives: float32 |
|---|---|
| 1.5 | -1.5 |
| 16777216 | -16777216 |
| 3.4028234663852886e38 | -3.4028234663852886e38 |

**Integers with a sign wrap around.**

| port 1: int8 | gives: int8 |
|---|---|
| 5 | -5 |
| 100 | -100 |
| -128 | -128 |

**Integers without a sign wrap around.**

| port 1: uint8 | gives: uint8 |
|---|---|
| 5 | 251 |
| 3 | 253 |
| 200 | 56 |

**At the limits of int16.**

| port 1: int16 | gives: int16 |
|---|---|
| -32768 | -32768 |
| 32767 | -32767 |

**At the limits of int32.**

| port 1: int32 | gives: int32 |
|---|---|
| -2147483648 | -2147483648 |
| 2147483647 | -2147483647 |

**At the limits of int64.**

| port 1: int64 | gives: int64 |
|---|---|
| -9223372036854775808 | -9223372036854775808 |
| 9223372036854775807 | -9223372036854775807 |

**At the limits of uint16.**

| port 1: uint16 | gives: uint16 |
|---|---|
| 0 | 0 |
| 65535 | 1 |

**At the limits of uint32.**

| port 1: uint32 | gives: uint32 |
|---|---|
| 0 | 0 |
| 4294967295 | 1 |

**At the limits of uint64.**

| port 1: uint64 | gives: uint64 |
|---|---|
| 0 | 0 |
| 18446744073709551615 | 1 |

### Abs: `abs`

The size of port 1, without its sign. The result keeps the type and the unit.

Formula: |a|

**Limits.** A NaN that goes in gives a NaN, and a comparison with it is false, but for !=. So abs(a - b) > limit does not report a sensor that gives NaN. To find a NaN, compare the value with itself: a != a. Integers wrap around: in int8, the size of -128 is -128 again, which is below every limit. Use a wider type.

**Values of float64, also infinite ones and a NaN.**

| port 1: float64 | gives: float64 |
|---|---|
| 1.5 | 1.5 |
| -4 | 4 |
| 0.1 | 0.1 |
| 1.7e308 | 1.7e308 |
| 1 | 1 |
| nan | nan |
| -inf | inf |

**Values of float32.**

| port 1: float32 | gives: float32 |
|---|---|
| 1.5 | 1.5 |
| 16777216 | 16777216 |
| 3.4028234663852886e38 | 3.4028234663852886e38 |

**Integers with a sign wrap around.**

| port 1: int8 | gives: int8 |
|---|---|
| 5 | 5 |
| 100 | 100 |
| -128 | -128 |

**Integers without a sign stay as they are.**

| port 1: uint8 | gives: uint8 |
|---|---|
| 5 | 5 |
| 3 | 3 |
| 200 | 200 |

**At the limits of int16.**

| port 1: int16 | gives: int16 |
|---|---|
| -32768 | -32768 |
| 32767 | 32767 |

**At the limits of int32.**

| port 1: int32 | gives: int32 |
|---|---|
| -2147483648 | -2147483648 |
| 2147483647 | 2147483647 |

**At the limits of int64.**

| port 1: int64 | gives: int64 |
|---|---|
| -9223372036854775808 | -9223372036854775808 |
| 9223372036854775807 | 9223372036854775807 |

**At the limits of uint16.**

| port 1: uint16 | gives: uint16 |
|---|---|
| 65535 | 65535 |

**At the limits of uint32.**

| port 1: uint32 | gives: uint32 |
|---|---|
| 4294967295 | 4294967295 |

**At the limits of uint64.**

| port 1: uint64 | gives: uint64 |
|---|---|
| 18446744073709551615 | 18446744073709551615 |

### Min: `min`

The smaller of port 1 and port 2. The result keeps the type and the unit.

Formula: min(a, b)

**Limits.** A NaN that goes in gives a NaN, and a comparison with it is false, but for !=.

**Values of float64, also infinite ones and a NaN.**

| port 1: float64 | port 2: float64 | gives: float64 |
|---|---|---|
| 1.5 | 2 | 1.5 |
| -4 | 1 | -4 |
| 0.1 | 0.2 | 0.1 |
| 1.7e308 | 1.7e308 | 1.7e308 |
| 1 | 2 | 1 |
| nan | 1 | nan |
| 1 | nan | nan |
| inf | 1 | 1 |
| -inf | 1 | -inf |
| nan | -inf | nan |

**Values of float32.**

| port 1: float32 | port 2: float32 | gives: float32 |
|---|---|---|
| 1.5 | 2 | 1.5 |
| 16777216 | 1 | 1 |
| 3.4028234663852886e38 | 3.4028234663852886e38 | 3.4028234663852886e38 |

**Integers with a sign.**

| port 1: int8 | port 2: int8 | gives: int8 |
|---|---|---|
| 5 | -3 | -3 |
| 100 | 100 | 100 |
| -128 | 1 | -128 |

**Integers without a sign.**

| port 1: uint8 | port 2: uint8 | gives: uint8 |
|---|---|---|
| 5 | 3 | 3 |
| 3 | 5 | 3 |
| 200 | 100 | 100 |

### Max: `max`

The larger of port 1 and port 2. The result keeps the type and the unit.

Formula: max(a, b)

**Limits.** A NaN that goes in gives a NaN, and a comparison with it is false, but for !=.

**Values of float64, also infinite ones and a NaN.**

| port 1: float64 | port 2: float64 | gives: float64 |
|---|---|---|
| 1.5 | 2 | 2 |
| -4 | 1 | 1 |
| 0.1 | 0.2 | 0.2 |
| 1.7e308 | 1.7e308 | 1.7e308 |
| 1 | 2 | 2 |
| nan | 1 | nan |
| 1 | nan | nan |
| inf | 1 | inf |
| -inf | 1 | 1 |
| inf | nan | nan |

**Values of float32.**

| port 1: float32 | port 2: float32 | gives: float32 |
|---|---|---|
| 1.5 | 2 | 2 |
| 16777216 | 1 | 16777216 |
| 3.4028234663852886e38 | 3.4028234663852886e38 | 3.4028234663852886e38 |

**Integers with a sign.**

| port 1: int8 | port 2: int8 | gives: int8 |
|---|---|---|
| 5 | -3 | 5 |
| 100 | 100 | 100 |
| -128 | 1 | 1 |

**Integers without a sign.**

| port 1: uint8 | port 2: uint8 | gives: uint8 |
|---|---|---|
| 5 | 3 | 5 |
| 3 | 5 | 5 |
| 200 | 100 | 200 |

### Multiply by a constant: `multiply`

Port 1 × a constant. The constant has the type of port 1 and no unit, so the result keeps the type and the unit. Two signals cannot be multiplied: that is a code block.

Formula: a × constant

**Limits.** A NaN that goes in gives a NaN, and a comparison with it is false, but for !=. Integers wrap around: in int8, 100 × 3 gives 44. Use a wider type.

**Values of float64, also too large ones and a NaN.** Constant: 2.5.

| port 1: float64 | gives: float64 |
|---|---|
| 1.5 | 3.75 |
| -4 | -10 |
| 0.1 | 0.25 |
| 1.7e308 | inf |
| 1 | 2.5 |
| nan | nan |
| -inf | -inf |

**Each result is rounded to float32.** Constant: 3.

| port 1: float32 | gives: float32 |
|---|---|
| 1.5 | 4.5 |
| 16777216 | 50331648 |
| 3.4028234663852886e38 | inf |

**Integers with a sign wrap around.** Constant: 3.

| port 1: int8 | gives: int8 |
|---|---|
| 5 | 15 |
| 100 | 44 |
| -128 | -128 |

**Integers without a sign wrap around.** Constant: 3.

| port 1: uint8 | gives: uint8 |
|---|---|
| 5 | 15 |
| 3 | 9 |
| 200 | 88 |

**The constant is rounded to the type.** Constant: 0.1.

| port 1: float32 | gives: float32 |
|---|---|
| 0.1 | 0.010000000707805157 |
| 9 | 0.9000000357627869 |
| 1 | 0.10000000149011612 |
| 1.0000001192092896 | 0.10000001639127731 |

**A product is exact before it wraps.** Constant: 4294967295.

| port 1: uint32 | gives: uint32 |
|---|---|
| 4294967295 | 1 |
| 2 | 4294967294 |

**A vector and one constant.** Constant: 2.

| port 1: int16[3] | gives: int16[3] |
|---|---|
| [10,20,30] | [20,40,60] |

**A vector and a constant for each place.** Constant: [1, 2, -3].

| port 1: int16[3] | gives: int16[3] |
|---|---|
| [10,20,30] | [10,40,-90] |

<!-- end: entries of the elements -->
