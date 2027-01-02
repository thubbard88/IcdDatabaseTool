# C++ checks

Do the C++ files compile without warnings, and do they do what is expected? The cases here are stand-ins, written by hand. The workbench does not generate block headers yet.

## Run

| With | Command | Checks |
|---|---|---|
| The script, without Bazel | `npm run cpp-check` | all cases, with every compiler that it finds |
| The same, as CI would | `npm run cpp-check -- --require` | no compiler is a failure, not a skip |
| Bazel, in `test/cpp` | `bazel test //... --jobs=2` | the cases in `cases/`, with the compiler that Bazel picks |

The options of the script are listed at the top of `scripts/cppCheck.mjs`. `npm test` does not compile any of these files.

## One folder is one case

`cases/<name>/`:

- `main.cpp`: the test body. It prints what it got.
- `expected.txt`: what it must print. It cannot be empty.
- other `.cpp`, `.h` and `.hpp` files: the block.
- `BUILD.bazel`: always the same two lines, as in the other cases. It lists no file.

`mustNotCompile/<name>/`:

- `wrong.cpp`: must be refused.
- `right.cpp`: the same without the mistake. It must compile.
- `errors.json`: a text that the compiler error must have, for `gcc` and for `clang`. Without it, a typing mistake in `wrong.cpp` would pass as success. Name the function in it: clang does not tell which parameter is wrong, and gcc does.

The script stops with exit code 2 when a folder or a C++ file lies where nobody reads it, such as `mustNotCompiles/` or `block.cc`. A header that no `.cpp` file includes is not compiled and not reported.

Write a body with the namespace in the name (`void standIn::step(...)`). Inside `namespace standIn { }`, other parameters give no error when the file is compiled: they make a second function, and only the linker finds that one is missing.

These cases are checked by the script only. Bazel has no simple built-in way to expect that a compile fails.

## Not done

- No static analysis and no MISRA check.
- Windows with MSVC.
