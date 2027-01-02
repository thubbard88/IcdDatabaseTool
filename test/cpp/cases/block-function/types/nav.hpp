// Types that exist in hand-written code and that fit what the model records. Written by hand.
#pragma once

#include <array>
#include <cstdint>

namespace nav {

enum class Reason : std::uint16_t { None = 0, Lost = 700 };

struct State {
  double altitude;
  std::array<std::uint8_t, 4> flags;
  Reason reason;
  int only_here;  // A member that the model does not record.
};

template <class T, int N>
struct Vec {
  T at[N];
};

struct Item {
  int number;
};

}  // namespace nav
