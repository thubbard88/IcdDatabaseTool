// The hand code of the block, as a team writes it.
#include <cstddef>

#include "icd_blocks/exec/scale.hpp"

void icd_blocks::exec::scale::Block::step(const In& in, const Out& out, Ports_98bcf108) {
  out.level.metres = static_cast<float>(static_cast<double>(in.value) * in.gain);
  out.level.count = 1;
  out.level.mode = in.mode;
  for (std::size_t i = 0; i < in.offsets.size(); ++i) out.shifted[i] = static_cast<std::int16_t>(in.offsets[i] + 1);
  out.ratio = static_cast<double>(in.value) / in.gain;
  out.active = in.mode == types::Mode::Active;
  out.same_handle = in.handle;
}
