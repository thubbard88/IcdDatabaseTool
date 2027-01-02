// The calling code of block exec. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/exec.hpp"
#include "icd_blocks/exec/sink.hpp"
#include "icd_blocks/exec/source.hpp"

namespace icd_blocks::exec {

Block::Block(const Parts& parts) : parts_(parts), children_{::icd_blocks::exec::stage::Block{parts.stage}} {}

void Block::init() {
  signals_.made = types::Handle{};
  signals_.queue_out = types::Handle{};
  signals_.total = std::int32_t{};
  counters_.sink = 0;
  parts_.relay.init();
  children_.stage.init();
  parts_.echo.init();
}

void Block::step(const Inputs& in, Outputs& out) {
  // 1 source
  ::icd_blocks::exec::source::Block::step({in.seed}, {signals_.made}, {});
  // 2 relay
  parts_.relay.step({signals_.made, parts_.stage.keeper_read}, {}, {});
  // 3 stage
  children_.stage.step({signals_.made, parts_.echo_ping, parts_.beep}, {signals_.queue_out});
  // 4 sink: every 2 steps, first at step 1
  if (counters_.sink == 0) {
    ::icd_blocks::exec::sink::Block::step({signals_.queue_out, parts_.stage.keeper_read, types::Handle{}}, {signals_.total}, {});
    counters_.sink = 2;
  }
  --counters_.sink;
  // 5 echo
  parts_.echo.step({parts_.stage.keeper_read}, {}, {});
  out.total = signals_.total;
}

std::int32_t Block::poke(const std::int32_t& value) {
  return parts_.stage.keeper_poke.poke(value);
}

}  // namespace icd_blocks::exec
