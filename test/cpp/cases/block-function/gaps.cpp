// What the block header does not refuse, as the design page says: writing to an in port through a const_cast, an out port that
// is never set, and a free function with types of its own. Written inside the namespace.
#include "icd_blocks/exec/gaps.hpp"

namespace icd_blocks::exec::gaps {

void Block::step(const In& in, const Out& out, Ports_86712f44) {
  const_cast<std::int32_t&>(in.value) += 1;
  out.one = in.value;  // out.two is never set.
}

struct Mine {
  int value;
};
// It has nothing to do with the block.
int step(const Mine& mine) { return mine.value; }

}  // namespace icd_blocks::exec::gaps
