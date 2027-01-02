// The types of the blocks. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <type_traits>
#include "queue/handle.hpp"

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

enum class Mode : std::uint8_t {
  Standby = 0,
  Active = 1,  // In use
};

// What the filter knows.
struct NavState {
  double altitude = 0.0;  // ft
  std::array<std::uint8_t, 64> flags{};
};

using Queue = ::queue::Handle;
static_assert(std::is_default_constructible_v<types::Queue> && std::is_copy_assignable_v<types::Queue>, "Queue needs a default constructor and copy assignment");
namespace icd_detail { inline types::Queue initial_Queue() { return queue::Handle{nullptr}; } }

}  // namespace icd_blocks::types
