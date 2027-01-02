// Block exec/guidance. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/filter/calls.hpp"
#include "icd_blocks/exec/guidance/limit.hpp"

namespace icd_blocks::exec::guidance {

class Block final {
  struct In {
    const std::int32_t& value;
    ::icd_blocks::exec::filter::calls::Call_read_clock& read_clock;
  };
  struct Out {
    std::int32_t& command;
  };

 public:
  /** True once the memory of a chart in here, on any level, held no state of it, until init() is called. Ask it after each step. */
  bool stateFault() const;
  void init();
  void step(const In& in, const Out& out);

 private:
  struct Signals {
    std::int32_t limited = 7;
    std::int32_t wanted{};
  };
  struct Children {
    ::icd_blocks::exec::guidance::limit::Block limit;
  };
  struct Last {
    std::int32_t limited = 7;
  };
  Signals signals_{};
  Children children_{};
  Last last_{};
};

}  // namespace icd_blocks::exec::guidance
