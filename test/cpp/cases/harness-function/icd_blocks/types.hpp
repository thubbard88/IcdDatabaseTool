// The types of the blocks. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <type_traits>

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

using Handle = const void*;
static_assert(std::is_default_constructible_v<types::Handle> && std::is_copy_assignable_v<types::Handle>, "Handle needs a default constructor and copy assignment");

enum class Mode : std::uint8_t {
  Standby = 0,
  Active = 1,
};

struct Level {
  float metres{};  // m
  std::uint8_t count{};
  types::Mode mode = types::Mode::Standby;
};

}  // namespace icd_blocks::types
