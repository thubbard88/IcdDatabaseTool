// Block exec/stage/keeper. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/calls.hpp"
#include "icd_blocks/exec/echo/calls.hpp"
#include "icd_blocks/exec/stage/keeper/calls.hpp"

namespace icd_blocks::exec::stage::keeper {

class Block {
 protected:
  struct Ports_fe6e64f2 {};
  struct In {
    const types::Handle& queue;
    ::icd_blocks::exec::echo::calls::Call_ping& ping;
    ::icd_blocks::exec::calls::Call_beep& beep;
  };
  struct Out {
    types::Handle& queue_out;
  };
  Block() = default;
  ~Block() = default;
  Block(const Block&) = default;
  Block& operator=(const Block&) = default;

 public:
  /** Seconds from one step of this block to the next. In the diagram it runs at 100 Hz. */
  static constexpr double kStepSeconds = 0.01;
  /** Hand code defines these two, with "final" on its class and "override" on each. */
  virtual void init() = 0;
  virtual void step(const In& in, const Out& out, Ports_fe6e64f2) = 0;
};

}  // namespace icd_blocks::exec::stage::keeper
