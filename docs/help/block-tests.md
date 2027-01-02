# Requirements and the test harness

At the end you have read which block does what, and run one test of the sample.

A **low-level requirement** is owned by exactly one block: that block implements it. A **high-level requirement** is allocated to blocks, to as many as serve it. The workbench holds only their IDs and titles. The full texts stay in your own files: CSV, or `.sdoc`, the text format of the free tool StrictDoc.

## Before you start

The code is written. See [Generate the code](block-code.md). You also need a C++ compiler.

## Read the requirements

1. Press **Software**, then **Requirements**, then **Of software blocks**.
2. Read the columns **Owner** and **Allocated to**.

You should see the 15 requirements of the sample. `FCC-LLR-041` is owned by `fcc.torque_schedule`.

![The requirements of the sample, with owner and blocks](pictures/blocks-requirements.png)

The sample has its requirements in `icd/requirements/fcc.sdoc`. In VS Code the last column says what is missing between the file and the blocks. The picture was taken outside VS Code, where no file is read, so it says "not assessed".

## The test harness

`blocks generate` also wrote a test program for each block, in `software/generated/icd_blocks_test`. It calls the block with values, and compares what comes out. The values are yours to choose. They go into one file for each requirement, in `icd_blocks_cases`. Such a file is written once, and no later run changes it.

1. Open `software/generated/icd_blocks_cases/fcc/torque_schedule/FCC-LLR-041.hpp`.
2. Between the inner braces, add this line:

```cpp
{Inputs{in::altitude{20000}, in::air_temp{-24}}, Expected{out::limit{80, 0.01}}},
```

It says: at 20000 ft and -24 degC, the limit is 80 %, give or take 0.01.

3. In the folder `software`, type:

```sh
c++ -std=c++17 -Igenerated generated/icd_blocks_test/fcc/torque_schedule_test.cpp torque_schedule.cpp -o torque_test
./torque_test
```

You should see "1 passed, 0 failed, 0 not run".

## What a passed run does not say

A requirement whose file has no values is `NOT RUN`, and the program still ends with exit code 0. With `./torque_test --all-tested` it counts as failed. A pass says only that these values came out. It says nothing about what you did not try, or about the computer in the aircraft.

With Bazel, a test without hand code is `SKIPPED`, but one without values is `PASSED`. For a release, test with `--test_env=ICD_BLOCKS_ALL_TESTED=1`: then both fail.

## If it does not work

- **The test of `trim_law` or `altitude_select` says `NOT RUN`, "not written yet".** These two are classes, and the test needs an object. Copy `trim_law_make_example.hpp`, which is beside the test, to `make.hpp` beside the cases, and write there the function that gives it. Until then `blocks generate` names the block each time, under "Not tested".
- **A file of values does not compile after you added a port.** Write a value for the new port in each line.
- **The file says "no longer used".** The block moved. Carry your cases over to the new file.
- **"not assessed" in VS Code too.** The requirement file was not read. The text above the table says why.

Next page: [Two people, one diagram](block-conflicts.md)
