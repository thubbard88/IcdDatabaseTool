// The types of the blocks. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <type_traits>
#include "types/nav.hpp"

namespace icd_blocks::types {

namespace icd_detail {
/** An array with this value in each element. */
template <class T, std::size_t N>
std::array<T, N> filled(const T& value) {
  std::array<T, N> all{};
  all.fill(value);
  return all;
}
}  // namespace icd_detail

using ItemRef = const ::nav::Item*;
static_assert(std::is_default_constructible_v<types::ItemRef> && std::is_copy_assignable_v<types::ItemRef>, "ItemRef needs a default constructor and copy assignment");

enum class Kind : std::uint8_t {
  Left = 1,
  Right = 2,
};

enum class Mode : std::uint8_t {
  Standby = 0,
  Active = 1,
};

using Raw = const void*;
static_assert(std::is_default_constructible_v<types::Raw> && std::is_copy_assignable_v<types::Raw>, "Raw needs a default constructor and copy assignment");

using Reason = ::nav::Reason;
static_assert(std::is_same_v<std::underlying_type_t<types::Reason>, std::uint16_t>, "Reason does not have std::uint16_t below it");
static_assert(static_cast<std::uint16_t>(types::Reason::None) == 0u, "Reason::None does not have the number 0");
static_assert(static_cast<std::uint16_t>(types::Reason::Lost) == 700u, "Reason::Lost does not have the number 700");

using State = ::nav::State;
static_assert(std::is_same_v<decltype(types::State::altitude), double>, "State::altitude does not have the recorded type");
static_assert(std::is_same_v<decltype(types::State::flags), std::array<std::uint8_t, 4>>, "State::flags does not have the recorded type");
static_assert(std::is_same_v<decltype(types::State::reason), types::Reason>, "State::reason does not have the recorded type");
namespace icd_detail { inline types::State initial_State() { return nav::State{100.0, {}, nav::Reason::None, 7}; } }

using Vector = ::nav::Vec<float, 3>;
static_assert(std::is_default_constructible_v<types::Vector> && std::is_copy_assignable_v<types::Vector>, "Vector needs a default constructor and copy assignment");
namespace icd_detail { inline types::Vector initial_Vector() { return nav::Vec<float, 3>{{1.0f, 2.0f, 3.0f}}; } }

enum class Wide : std::int64_t {
  Lowest = -9223372036854775807 - 1,
  Zero = 0,
};

struct NavState {
  double altitude = 2.5;  // ft
  std::array<std::uint8_t, 4> flags = types::icd_detail::filled<std::uint8_t, 4>(3);
  types::Mode mode = types::Mode::Active;
  types::Wide wide = types::Wide::Lowest;
  float gain = 1.0f;
  std::uint64_t big = 18446744073709551615u;
  types::State state = types::icd_detail::initial_State();
  std::array<types::Vector, 2> many = types::icd_detail::filled<types::Vector, 2>(types::icd_detail::initial_Vector());
};

}  // namespace icd_blocks::types
