# C++ checks

Do the C++ files compile without warnings, and do they do what is expected? The `block-…` cases compile the block headers that the workbench generates (#433); `block-calls` and `block-handles` also compile and run the code that calls the blocks (#434, #451). The `chart-…` case runs the traces through the C++ of the charts (#446), the `logic-…` cases run the code of logic blocks (#449). The `harness-…` cases compile and run the test harness of one block (#437): `main.cpp` is the generated program, and the files in `icd_blocks_cases/` are written by hand, as a team writes them. The `stand-in-…` cases are written by hand.

## Run

| With | Command | Checks |
|---|---|---|
| The script, without Bazel | `npm run cpp-check` | all cases, with every compiler that it finds |
| The same, as CI would | `npm run cpp-check -- --require` | as above; GCC or clang missing is a failure |
| Bazel, in `test/cpp` | `bazel test //... --jobs=2` | the cases in `cases/`, with the compiler that Bazel picks |

The script and Bazel compile every case as C++17 and as C++20, with `-Wall -Wextra -Werror -pedantic`. A program of `cases/` is built and run twice: without optimization and with `-O2`.

CI needs GCC and clang. On macOS `c++` and `g++` are clang. So name a real GCC, for example from Homebrew: `npm run cpp-check -- --require --compilers g++-16,clang++`.

The options of the script are listed at the top of `scripts/cppCheck.mjs`. `npm test` does not compile any of the files in this folder.

## One folder is one case

`cases/<name>/`:

- `main.cpp`: the test body. It prints what it got.
- `expected.txt`: what it must print. It cannot be empty.
- other `.cpp`, `.h` and `.hpp` files: the block.
- `BUILD.bazel`: always the same two lines, as in the other cases. It lists no file.
- `no-fp-contract`, empty: only for chart and logic cases. The case is then compiled with `-ffp-contract=off`, as their libraries are.

Each header of a case is also compiled by itself. So a header includes what it uses.

Files that the workbench generates are written into a copy of the case before the compile, by the functions in `GENERATORS` in the script: one line for each generator. One that writes no file into any case is a failure. Bazel does not run them.

`npm test` also compiles random programs with their calling code and holds what they do against a reference in TypeScript (`test/blocks/generate/run.test.ts`). It skips without a compiler, but for the build server.

So the generated files of a case in `cases/` are checked in, for Bazel, and the script fails when one of them is not what is generated now. For the block headers (`scripts/blockCpp.mjs`, with the programs in `test/blocks/generate/cppModels.ts`), the charts (`scripts/chartCpp.mjs`, with `chartModels.ts`) and the logic blocks (`scripts/logicBlockCpp.mjs`, with `logicCases.ts`, the harnesses with `harnessModels.ts`) record them again with `RECORD=1 npx vitest run test/blocks/generate`, and read the difference. The cases in `mustNotCompile/` get theirs at each run, and have none checked in.

`mustNotCompile/<name>/`:

- `wrong.cpp`: must be refused.
- `right.cpp`: the same without the mistake. It must compile.
- `errors.json`: a text that the compiler error must have, for `gcc` and for `clang`. Without it, a typing mistake in `wrong.cpp` would pass as success. Name the function in it: clang does not tell which parameter is wrong, and gcc does.

The script stops with exit code 2 when a folder or a C++ file lies where nobody reads it, such as `mustNotCompiles/` or `block.cc`, and when a case has a file without an ending that is not `no-fp-contract`.

Write a body with the namespace in the name (`void standIn::step(...)`). Inside `namespace standIn { }`, other parameters give no error when the file is compiled: they make a second function, and only the linker finds that one is missing.

These cases are checked by the script only. Bazel has no simple built-in way to expect that a compile fails. Their headers are not compiled by themselves, as a header may be the thing that has to be refused.

## Not done

- No static analysis and no MISRA check.
- Windows with MSVC.
