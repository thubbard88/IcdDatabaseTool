# Requirements and the test harness

At the end you have read which block does what, and run one test of the sample.

A **low-level requirement** is owned by exactly one block: that block implements it. A **high-level requirement** is allocated to blocks, to as many as serve it. The workbench holds only their IDs and titles. Your own files, CSV or StrictDoc, stay the source.

## Before you start

The code is written. See [Generate the code](block-code.md). You also need a C++ compiler.

## Read the requirements

1. Press **Software**, then **Requirements**, then **Of software blocks**.
2. Read the columns **Owner** and **Allocated to**.

You should see the 14 requirements of the sample. `FCC-LLR-041` is owned by `fcc.torque_schedule`.

![The requirements of the sample, with owner and blocks](pictures/blocks-requirements.png)

The sample has its requirements in `icd/requirements/fcc.sdoc`. In the editor the table also says what is missing from the file.

## The test harness

The command wrote a test for each block in `software/generated/icd_blocks_test`. The values to try are yours: one file for each requirement, in `icd_blocks_cases`. Each is written once and never again.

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

A case without a step is **NOT RUN**, and the run still ends well. Give `--all-tested` to count it as failed. A pass says only that these values came out. It says nothing about what you did not try, or about the computer in the aircraft.

## If it does not work

- **The test of a class block does not compile.** Write its `make.hpp`: it gives the object to test.
- **A step does not compile after you added a port.** Write a value for the new port.
- **The file says "no longer used".** The block moved. Carry your cases over to the new file.
- **The requirement is "not assessed".** The files are not read in this view.

Back to [Get started](start.md)
