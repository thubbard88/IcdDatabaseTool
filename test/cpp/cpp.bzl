"""The targets of one case in cases/. No file is listed by name, but for main.cpp and expected.txt."""

load("@rules_cc//cc:defs.bzl", "cc_binary", "cc_library", "cc_test")
load("//:flags.bzl", "FLAGS", "NO_CONTRACT_FILE", "NO_CONTRACT_FLAG", "STANDARDS")

def _include_only_impl(ctx):
    ctx.actions.write(ctx.outputs.out, "#include \"%s\"\n" % ctx.attr.header)

# A .cpp file that includes one header and nothing else.
_include_only = rule(
    implementation = _include_only_impl,
    attrs = {"header": attr.string(), "out": attr.output()},
)

def cpp_case():
    """For each standard: the block, the program that runs it (main.cpp), the test of what it prints, and each header by itself."""

    headers = native.glob(["**/*.h", "**/*.hpp"], allow_empty = True)
    alone = []
    for i, header in enumerate(headers):
        _include_only(name = "include_%d" % i, header = header, out = "alone%d.cpp" % i)
        alone.append("alone%d.cpp" % i)

    flags = FLAGS
    if native.glob([NO_CONTRACT_FILE], allow_empty = True):
        flags = FLAGS + [NO_CONTRACT_FLAG]

    for standard in STANDARDS:
        suffix = standard.replace("c++", "_cpp")

        # Not "includes": Bazel then hides the warnings of these headers.
        copts = ["-std=" + standard] + flags + ["-I" + native.package_name()]
        cc_library(
            name = "block" + suffix,
            srcs = native.glob(["**/*.cpp"], exclude = ["main.cpp"], allow_empty = True),
            hdrs = headers,
            copts = copts,
        )
        if alone:
            cc_library(
                name = "headers" + suffix,
                srcs = alone,
                copts = copts,
                deps = [":block" + suffix],
            )
        cc_binary(
            name = "program" + suffix,
            srcs = ["main.cpp"],
            copts = copts,
            deps = [":block" + suffix],
        )
        cc_test(
            name = "test" + suffix,
            size = "small",
            srcs = ["//tools:compare.cpp"],
            args = ["$(rootpath :program%s)" % suffix, "$(rootpath expected.txt)"],
            copts = ["-std=" + standard] + FLAGS,
            data = [":program" + suffix, "expected.txt"],
        )
