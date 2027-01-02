// Block exec/stage. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/calls.hpp"
#include "icd_blocks/exec/echo/calls.hpp"
#include "icd_blocks/exec/stage/keeper.hpp"
#include "icd_blocks/exec/stage/keeper/calls.hpp"

namespace icd_blocks::exec::stage {

class Block final {
  struct In {
    const types::Handle& queue;
    ::icd_blocks::exec::echo::calls::Call_ping& ping;
    ::icd_blocks::exec::calls::Call_beep& beep;
  };
  struct Out {
    types::Handle& queue_out;
  };

 public:
  struct Parts {
    ::icd_blocks::exec::stage::keeper::Block& keeper;
    ::icd_blocks::exec::stage::keeper::calls::Call_read& keeper_read;
    ::icd_blocks::exec::stage::keeper::calls::Call_poke& keeper_poke;
  };
  explicit Block(const Parts& parts);
  void init();
  void step(const In& in, const Out& out);

 private:
  struct Signals {
    types::Handle queue_out{};
  };
  Parts parts_;
  Signals signals_{};
};

}  // namespace icd_blocks::exec::stage
