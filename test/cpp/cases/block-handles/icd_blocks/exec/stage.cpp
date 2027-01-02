// The calling code of block exec/stage. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/exec/stage.hpp"

namespace icd_blocks::exec::stage {

Block::Block(const Parts& parts) : parts_(parts) {}

void Block::init() {
  signals_.queue_out = types::Handle{};
  parts_.keeper.init();
}

void Block::step(const In& in, const Out& out) {
  // 3.1 keeper
  parts_.keeper.step({in.queue, in.ping, in.beep}, {signals_.queue_out}, {});
  out.queue_out = signals_.queue_out;
}

}  // namespace icd_blocks::exec::stage
