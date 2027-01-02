// Block exec. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/calls.hpp"
#include "icd_blocks/exec/echo.hpp"
#include "icd_blocks/exec/echo/calls.hpp"
#include "icd_blocks/exec/relay.hpp"
#include "icd_blocks/exec/stage.hpp"

namespace icd_blocks::exec {

class Block final {
 public:
  struct Inputs {
    std::int32_t seed{};
  };
  struct Outputs {
    std::int32_t total{};
  };
  struct Parts {
    ::icd_blocks::exec::calls::Call_beep& beep;
    ::icd_blocks::exec::relay::Block& relay;
    ::icd_blocks::exec::stage::Block::Parts stage;
    ::icd_blocks::exec::echo::Block& echo;
    ::icd_blocks::exec::echo::calls::Call_ping& echo_ping;
  };
  explicit Block(const Parts& parts);
  /** A call from outside. Only between two steps. */
  std::int32_t poke(const std::int32_t& value);
  void init();
  void step(const Inputs& in, Outputs& out);

 private:
  struct Signals {
    types::Handle made{};
    types::Handle queue_out{};
    std::int32_t total{};
  };
  struct Children {
    ::icd_blocks::exec::stage::Block stage;
  };
  struct Counters {
    std::uint32_t sink = 0;
  };
  Parts parts_;
  Signals signals_{};
  Children children_;
  Counters counters_{};
};

}  // namespace icd_blocks::exec
