// The test of block exec/scale. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks_test/exec/scale_test.hpp"

#if defined(ICD_BLOCKS_NO_HAND_CODE)
/** Hand code that the test needs is not there yet. So nothing is run, and nothing counts as passed. */
int main(int argc, char** argv) {
  const std::vector<::icd_test::Untested> all{
      {"LLR 3/a", "Nothing is checked yet"},
      {"LLR-1", "Scale the value by \"gain\" & <limit> \?\?/"},
      {"LLR-2", ""},
  };
  const char* why = "Not run: hand code that this test needs has no Bazel label. BUILD.bazel says of which block.";
  return ::icd_test::notWritten("exec/scale", all, why, argc, argv);
}
#else
#include "icd_blocks_cases/exec/scale/LLR_3_a_8a9620.hpp"
#include "icd_blocks_cases/exec/scale/LLR-1.hpp"
#include "icd_blocks_cases/exec/scale/LLR-2.hpp"

namespace icd_blocks_cases::exec::scale::icd_case {
namespace {

/** The variables of the ports. An out port that the block does not write in a step keeps its value. */
struct Held {
  float i1{};  // value
  double i2{};  // gain
  std::array<std::int16_t, 3> i3{};  // offsets
  types::Mode i4 = types::Mode::Standby;  // mode
  types::Handle i5{};  // handle
  types::Level o1{};  // level
  std::array<std::int16_t, 3> o2{};  // shifted
  double o3{};  // ratio
  bool o4{};  // active
  types::Handle o5{};  // same_handle
};

/** Every in port to its first value. */
void start(Held& held) {
  held.i1 = float{};
  held.i2 = double{};
  held.i3.fill({});
  held.i4 = types::Mode::Standby;
  held.i5 = types::Handle{};
}

void callOnce(Held& held) {
  ::icd_blocks::exec::scale::Block::step({held.i1, held.i2, held.i3, held.i4, held.i5}, {held.o1, held.o2, held.o3, held.o4, held.o5}, {});
}

::icd_test::Ran runCase(const Case& c) {
  Held held{};
  start(held);
  ::icd_test::Ran ran;
  ::icd_test::Findings found;
  for (const Step& step : c.steps) {
    ++found.step;
    held.i1 = step.in.p1.value;
    held.i2 = step.in.p2.value;
    held.i3 = step.in.p3.value;
    held.i4 = step.in.p4.value;
    held.i5 = step.in.p5.value;
    callOnce(held);
    ::icd_test::unchanged(found, "value", held.i1, step.in.p1.value);
    ::icd_test::unchanged(found, "gain", held.i2, step.in.p2.value);
    ::icd_test::unchanged(found, "offsets", held.i3, step.in.p3.value);
    ::icd_test::unchanged(found, "mode", held.i4, step.in.p4.value);
    ran.checked = ran.checked || step.out.p1.checked;
    ::icd_test::check(found, "level", held.o1, step.out.p1);
    ran.checked = ran.checked || step.out.p2.checked;
    ::icd_test::check(found, "shifted", held.o2, step.out.p2);
    ran.checked = ran.checked || step.out.p3.checked;
    ::icd_test::check(found, "ratio", held.o3, step.out.p3);
    ran.checked = ran.checked || step.out.p4.checked;
    ::icd_test::check(found, "active", held.o4, step.out.p4);
    if (step.check != nullptr) {
      ran.checked = true;
      if (!step.check()) found.add("check", "your function says that the step is wrong");
    }
  }
  ran.wrong = found.all;
  return ran;
}

}  // namespace
}  // namespace icd_blocks_cases::exec::scale::icd_case

int main(int argc, char** argv) {
  using namespace icd_blocks_cases::exec::scale::icd_case;
  const std::vector<::icd_test::Requirement<Case>> all{
      {"LLR 3/a", "Nothing is checked yet", cases_LLR_3_a_8a9620},
      {"LLR-1", "Scale the value by \"gain\" & <limit> \?\?/", cases_LLR_1},
      {"LLR-2", "", cases_LLR_2},
  };
  return ::icd_test::run("exec/scale", all, runCase, "out port same_handle, as its type is opaque", argc, argv);
}
#endif
