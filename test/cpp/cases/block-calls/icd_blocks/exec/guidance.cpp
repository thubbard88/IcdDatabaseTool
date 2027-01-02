// The calling code of block exec/guidance. Generated from working copy on baseline B1. Do not edit.
#include "icd_blocks/exec/guidance.hpp"
#include "icd_blocks/exec/guidance/law.hpp"

namespace icd_blocks::exec::guidance {

void Block::init() {
  signals_.limited = std::int32_t{7};
  signals_.wanted = std::int32_t{};
  last_.limited = std::int32_t{7};
  children_.limit.init();
}

void Block::step(const In& in, const Out& out) {
  // 2.1 law
  ::icd_blocks::exec::guidance::law::Block::step({in.value, last_.limited, in.read_clock}, {signals_.wanted}, {});
  // 2.2 limit
  children_.limit.step({signals_.wanted}, {signals_.limited});
  out.command = signals_.limited;
  last_.limited = signals_.limited;
}

bool Block::stateFault() const {
  return children_.limit.stateFault();
}

}  // namespace icd_blocks::exec::guidance
