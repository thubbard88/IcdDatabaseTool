// What a case of block exec/scale is made of. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include "icd_blocks_test/harness.hpp"
#include "icd_blocks/exec/scale.hpp"

namespace icd_test {
template <>
struct Written<::icd_blocks::types::Level> {
  struct AllMembers {
    AllMembers(const Asked<float>& a1, const Asked<::std::uint8_t>& a2, const Asked<::icd_blocks::types::Mode>& a3) {
      value.metres = Written<float>::of(a1);
      value.count = Written<::std::uint8_t>::of(a2);
      value.mode = Written<::icd_blocks::types::Mode>::of(a3);
    }
    template <class U, std::enable_if_t<std::is_same_v<U, ::icd_blocks::types::Level>, int> = 0>
    AllMembers(const U& whole) : value(whole) {}
    ::icd_blocks::types::Level value{};
  };
  using type = AllMembers;
  static const ::icd_blocks::types::Level& of(const AllMembers& v) { return v.value; }
};
}  // namespace icd_test

namespace icd_test {
template <>
struct Compare<::icd_blocks::types::Mode, void> {
  static std::string name(::icd_blocks::types::Mode v) {
    const char* word = "";
    if (v == ::icd_blocks::types::Mode::Standby) word = "Standby ";
    if (v == ::icd_blocks::types::Mode::Active) word = "Active ";
    return word + ("(" + text(static_cast<std::underlying_type_t<::icd_blocks::types::Mode>>(v)) + ")");
  }
  static void same(Findings& found, const std::string& where, const ::icd_blocks::types::Mode& got, const ::icd_blocks::types::Mode& want, const Tolerance&) {
    if (got != want) found.add(where, "got " + name(got) + ", expected " + name(want));
  }
};
}  // namespace icd_test

namespace icd_test {
template <>
struct Compare<::icd_blocks::types::Level, void> {
  static void same(Findings& found, const std::string& where, const ::icd_blocks::types::Level& got, const ::icd_blocks::types::Level& want, const Tolerance& t) {
    ::icd_test::same(found, where + ".metres", got.metres, want.metres, t);
    ::icd_test::same(found, where + ".count", got.count, want.count, t);
    ::icd_test::same(found, where + ".mode", got.mode, want.mode, t);
  }
};
}  // namespace icd_test

namespace icd_blocks_cases::exec::scale::icd_case {

namespace types = ::icd_blocks::types;

/** One for each port. */
namespace tags {
struct value;
struct gain;
struct offsets;
struct mode;
struct handle;
struct level;
struct shifted;
struct ratio;
struct active;
}  // namespace tags

namespace in {
using value = ::icd_test::Value<float, ::icd_blocks_cases::exec::scale::icd_case::tags::value>;
using gain = ::icd_test::Value<double, ::icd_blocks_cases::exec::scale::icd_case::tags::gain>;
using offsets = ::icd_test::Value<::std::array<::std::int16_t, 3>, ::icd_blocks_cases::exec::scale::icd_case::tags::offsets>;
using mode = ::icd_test::Value<::icd_blocks::types::Mode, ::icd_blocks_cases::exec::scale::icd_case::tags::mode>;
using handle = ::icd_test::Value<::icd_blocks::types::Handle, ::icd_blocks_cases::exec::scale::icd_case::tags::handle>;
}  // namespace in

namespace out {
using level = ::icd_test::Near<::icd_blocks::types::Level, ::icd_blocks_cases::exec::scale::icd_case::tags::level>;
using shifted = ::icd_test::Exact<::std::array<::std::int16_t, 3>, ::icd_blocks_cases::exec::scale::icd_case::tags::shifted>;
using ratio = ::icd_test::Near<double, ::icd_blocks_cases::exec::scale::icd_case::tags::ratio>;
using active = ::icd_test::Exact<bool, ::icd_blocks_cases::exec::scale::icd_case::tags::active>;
}  // namespace out

/** The values of all in ports in one step, in this order. */
struct Inputs {
  explicit Inputs(const in::value& a1, const in::gain& a2, const in::offsets& a3, const in::mode& a4, const in::handle& a5)
      : p1(a1), p2(a2), p3(a3), p4(a4), p5(a5) {}
  in::value p1;  // value
  in::gain p2;  // gain
  in::offsets p3;  // offsets
  in::mode p4;  // mode
  in::handle p5;  // handle
};

/** What is expected of the out ports after one step, in this order. */
struct Expected {
  explicit Expected(const out::level& a1, const out::shifted& a2, const out::ratio& a3, const out::active& a4)
      : p1(a1), p2(a2), p3(a3), p4(a4) {}
  out::level p1;  // level
  out::shifted p2;  // shifted
  out::ratio p3;  // ratio
  out::active p4;  // active
};

/** One call of the block. `check`, where given, is a function of yours that says whether the step was right. */
struct Step {
  Step(const Inputs& inputs, const Expected& expected, bool (*checkAfter)() = nullptr) : in(inputs), out(expected), check(checkAfter) {}
  Inputs in;
  Expected out;
  bool (*check)();
};

/** init() comes before the first step. */
struct Case {
  const char* name;
  std::vector<Step> steps;
};

}  // namespace icd_blocks_cases::exec::scale::icd_case
