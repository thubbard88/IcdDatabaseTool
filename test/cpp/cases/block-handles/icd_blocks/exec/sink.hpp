// Block exec/sink. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/stage/keeper/calls.hpp"

namespace icd_blocks::exec::sink {

class Block {
  struct Ports_38e8eef8 {};
  struct In {
    const types::Handle& queue;
    ::icd_blocks::exec::stage::keeper::calls::Call_read& read;
    const types::Handle& unused;
  };
  struct Out {
    std::int32_t& total;
  };

 public:
  /** Seconds from one step of this block to the next. In the diagram it runs at 50 Hz. */
  static constexpr double kStepSeconds = 0.02;
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, Ports_38e8eef8);
};

}  // namespace icd_blocks::exec::sink
