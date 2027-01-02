// A caller that was written when ticks was a std::uint32_t. It must not compile.
#include "icd_blocks/exec/sink.hpp"

namespace icd_blocks::exec::sink {

void Block::step(const In& in, const Out& out, Ports_38e8eef8) {
  std::uint32_t ticks = 0;
  in.read.read(1, ticks);
  out.total = static_cast<std::int32_t>(ticks);
}

}  // namespace icd_blocks::exec::sink
