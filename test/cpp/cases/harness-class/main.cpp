// The test of block exec/counter. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks_test/exec/counter_test.hpp"

#if defined(ICD_BLOCKS_NO_HAND_CODE) || !__has_include("icd_blocks_cases/exec/counter/make.hpp")
/** Hand code that the test needs is not there yet. So nothing is run, and nothing counts as passed. */
int main(int argc, char** argv) {
  const std::vector<::icd_test::Untested> all{
      {"LLR-7", "Add the step while enabled"},
  };
#if defined(ICD_BLOCKS_NO_HAND_CODE)
  const char* why = "Not run: hand code that this test needs has no Bazel label. BUILD.bazel says of which block.";
#else
  const char* why = "Not run: not written yet. Copy icd_blocks_test/exec/counter_make_example.hpp to icd_blocks_cases/exec/counter/make.hpp, and write there what it shows.";
#endif
  return ::icd_test::notWritten("exec/counter", all, why, argc, argv);
}
#else
#include "icd_blocks_cases/exec/counter/make.hpp"
#include "icd_blocks_cases/exec/counter/LLR-7.hpp"

namespace icd_blocks_cases::exec::counter::icd_case {
namespace {

/** The variables of the ports. An out port that the block does not write in a step keeps its value. */
struct Held {
  bool i1{};  // enable
  std::int32_t o1 = 0;  // total
  std::uint32_t o2{};  // steps
};

/** Every in port to its first value. */
void start(Held& held) {
  held.i1 = bool{};
}

void callOnce(Calls& calls, ::icd_blocks::exec::counter::Block& block, Held& held) {
  block.step({held.i1, calls.read_step}, {held.o1, held.o2}, {});
}

::icd_test::Ran runCase(const Case& c) {
  Calls calls{};
  // One object for all cases, so that an init() that does not bring back the start is found.
  static auto object = make();
  ::icd_blocks::exec::counter::Block& block = object;
  block.init();
  Held held{};
  start(held);
  ::icd_test::Ran ran;
  ::icd_test::Findings found;
  for (const Step& step : c.steps) {
    ++found.step;
    held.i1 = step.in.p1.value;
    callOnce(calls, block, held);
    ::icd_test::unchanged(found, "enable", held.i1, step.in.p1.value);
    ran.checked = ran.checked || step.out.p1.checked;
    ::icd_test::check(found, "total", held.o1, step.out.p1);
    ran.checked = ran.checked || step.out.p2.checked;
    ::icd_test::check(found, "steps", held.o2, step.out.p2);
    if (step.check != nullptr) {
      ran.checked = true;
      if (!step.check()) found.add("check", "your function says that the step is wrong");
    }
  }
  ran.wrong = found.all;
  return ran;
}

}  // namespace
}  // namespace icd_blocks_cases::exec::counter::icd_case

int main(int argc, char** argv) {
  using namespace icd_blocks_cases::exec::counter::icd_case;
  const std::vector<::icd_test::Requirement<Case>> all{
      {"LLR-7", "Add the step while enabled", cases_LLR_7},
  };
  return ::icd_test::run("exec/counter", all, runCase, "", argc, argv);
}
#endif
