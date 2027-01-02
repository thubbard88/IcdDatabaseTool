"""The targets of one case in cases/. No file is listed by name, but for main.cpp and expected.txt."""

load("@rules_cc//cc:defs.bzl", "cc_binary", "cc_library", "cc_test")
load("//:flags.bzl", "FLAGS", "NO_CONTRACT_FILE", "NO_CONTRACT_FLAG", "OPTIMIZED", "STANDARDS")

def _include_only_impl(ctx):
    ctx.actions.write(ctx.outputs.out, "#include \"%s\"\n" % ctx.attr.header)

# A .cpp file that includes one header and nothing else.
_include_only = rule(
    implementation = _include_only_impl,
    attrs = {"header": attr.string(), "out": attr.output()},
)

def cpp_case():
    """For each standard, without optimization and with it: the block, the program that runs it (main.cpp) and the test of what it prints. And each header by itself."""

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

        for end, level in [("", []), ("_opt", [OPTIMIZED])]:
            name = suffix + end

            # Not "includes": Bazel then hides the warnings of these headers.
            copts = ["-std=" + standard] + flags + level + ["-I" + native.package_name()]
            cc_library(
                name = "block" + name,
                srcs = native.glob(["**/*.cpp"], exclude = ["main.cpp"], allow_empty = True),
                hdrs = headers,
                copts = copts,
            )

            # A header by itself only has to compile, so once is enough.
            if alone and not level:
                cc_library(
                    name = "headers" + name,
                    srcs = alone,
                    copts = copts,
                    deps = [":block" + name],
                )
            cc_binary(
                name = "program" + name,
                srcs = ["main.cpp"],
                copts = copts,
                deps = [":block" + name],
            )
            cc_test(
                name = "test" + name,
                size = "small",
                srcs = ["//tools:compare.cpp"],
                args = ["$(rootpath :program%s)" % name, "$(rootpath expected.txt)"],
                copts = ["-std=" + standard] + FLAGS,
                data = [":program" + name, "expected.txt"],
            )
