# Software blocks: reference

The how-to pages start at [What a block is](help/software-blocks.md). This page points to the rules.

Coming from Simulink or Stateflow? Read [what is different](software-blocks-from-simulink.md) first.

## Where the rules are

| To know | Read |
|---|---|
| Records, IDs, how a project stores blocks, and how two people's changes are put together | [Design of block diagrams](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/software-blocks.md) |
| Every element of a logic block: the closed list, with its limits | [Logic rules](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/software-blocks-logic.md) |
| What a chart does, step by step | [Chart rules](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/software-blocks-charts.md) |
| The generated files, the form of hand code, Bazel | [Design, section 6](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/software-blocks.md#6-generated-files) |
| The command `blocks generate` and the tests it writes | [Command line](cli.md#generate-the-code-of-software-blocks) |
| The checks of blocks | [Checks](checker.md) |

## The generated files

| File | Written | Holds |
|---|---|---|
| `icd_blocks/types.hpp` | each run | the structs and enumerations |
| `icd_blocks/<block>.hpp`, `.cpp` | each run | the header of a block, and the code of parent, chart and logic blocks |
| `icd_blocks_test/<block>_test.cpp` | each run | the test of a block |
| `icd_blocks_cases/<block>/…` | once, and `make.hpp` only by you | the test cases and objects, which are yours |
| `BUILD.bazel`, `generated.json` | each run | the targets, and the list of files |

Do not edit files that are written at each run.

## Not supported

Parallel states and events in charts. One block in several places. One member taken out of a struct on a line. Actions on transitions. Lists of changing length. Lines between root blocks. More than one thread. C, and the Microsoft compiler. The code that fills the ports of a root block from bus messages. Reading C++, and running Bazel or tests from the editor.

## What is claimed, and what is not

| Claimed | Not claimed |
|---|---|
| The gates on true and false give the results that the public documentation of the Logical Operator block of Simulink describes | Integer arithmetic, NaN, and time compared with Simulink |
| The notation of charts, `duration` and `after` follow the public documentation of Stateflow | That a chart behaves as Stateflow does in every step |
| The generated code of charts and logic blocks gives the results of the reference in the workbench, as the tests of the project compare them | Anything about a target computer or its timing |
| | Anything run in MATLAB or Simulink. Nothing was |

The results are those of an evaluation tool. Verify them independently before you rely on them.
