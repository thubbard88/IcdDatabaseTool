// Makes the objects of the class blocks and connects the call ports, as the calling code will do.
#include <cstdint>
#include <iostream>

#include "blocks.hpp"
#include "icd_blocks/exec/user.hpp"

int main() {
  Filter filter;
  Logger logger;
  Beeper beeper;
  icd_blocks::exec::filter::Block& block = filter;
  filter.init();
  logger.init();

  const double altitude = 100.0;
  const icd_blocks::types::Handle queue = icd_blocks::types::icd_detail::initial_Handle();
  double smooth = 0.0;
  std::uint64_t time = 0;
  std::uint32_t count = 0;
  for (int i = 0; i < 3; ++i) {
    icd_blocks::exec::user::Block::step({filter, beeper}, {time}, {});
    block.step({altitude, queue}, {smooth}, {});
    static_cast<icd_blocks::exec::logger::Block&>(logger).step({filter}, {count}, {});
    std::cout << smooth << ' ' << time << ' ' << count << ' ' << beeper.total << '\n';
  }
}
