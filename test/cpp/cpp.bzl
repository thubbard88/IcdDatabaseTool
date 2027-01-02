"""The targets of one case in cases/. No file is listed by name, but for main.cpp and expected.txt."""

load("@rules_cc//cc:defs.bzl", "cc_binary", "cc_library", "cc_test")
load("//:flags.bzl", "FLAGS")

def cpp_case():
    """The block (header and body), the program that runs it (main.cpp), and the test of what it prints."""

    # Not "includes": Bazel then hides the warnings of these headers.
    copts = FLAGS + ["-I" + native.package_name()]
    cc_library(
        name = "block",
        srcs = native.glob(["**/*.cpp"], exclude = ["main.cpp"], allow_empty = True),
        hdrs = native.glob(["**/*.h", "**/*.hpp"], allow_empty = True),
        copts = copts,
    )
    cc_binary(
        name = "program",
        srcs = ["main.cpp"],
        copts = copts,
        deps = [":block"],
    )
    cc_test(
        name = "test",
        size = "small",
        srcs = ["//tools:compare.cpp"],
        args = ["$(rootpath :program)", "$(rootpath expected.txt)"],
        copts = FLAGS,
        data = [":program", "expected.txt"],
    )
