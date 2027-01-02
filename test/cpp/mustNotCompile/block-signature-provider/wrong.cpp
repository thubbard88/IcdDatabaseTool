// A provider that was written when ticks was a std::uint32_t. It must not compile.
#include "icd_blocks/exec/stage/keeper.hpp"

namespace calls = icd_blocks::exec::stage::keeper::calls;

class Keeper final : public icd_blocks::exec::stage::keeper::Block, public calls::Call_read, public calls::Call_poke {
 public:
  void init() override;
  void step(const In& in, const Out& out, Ports_fe6e64f2) override;
  bool read(const std::int32_t& scale, std::uint32_t& ticks) override;
  std::int32_t poke(const std::int32_t& value) override;
};
