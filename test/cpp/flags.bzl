"""The compiler flags. scripts/cppCheck.mjs has the same, and test/cppCheck.test.ts compares the two."""

STANDARDS = ["c++17", "c++20"]

FLAGS = ["-Wall", "-Wextra", "-Werror", "-pedantic"]

# A case with this file is compiled with this flag too.
NO_CONTRACT_FILE = "no-fp-contract"

NO_CONTRACT_FLAG = "-ffp-contract=off"

# Each program that runs is built a second time with this flag.
OPTIMIZED = "-O2"
