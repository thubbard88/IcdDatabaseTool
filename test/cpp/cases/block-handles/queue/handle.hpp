// A handle that exists in hand-written code. Written by hand. The workbench records its name and never reads this file.
#pragma once

#include <cstdint>

namespace queue {
class Handle {
 public:
  Handle() = default;
  static Handle open(std::int32_t number) {
    Handle h;
    h.number_ = number;
    return h;
  }
  std::int32_t number() const { return number_; }

 private:
  std::int32_t number_ = -1;
};
}  // namespace queue
