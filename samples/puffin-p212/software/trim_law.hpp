// Made-up sample code of the Puffin P-212. The code of block fcc/trim_law.
#pragma once

#include "icd_blocks/fcc/trim_law.hpp"

namespace puffin {

class TrimLaw final : public icd_blocks::fcc::trim_law::Block {
 public:
  void init() override;
  void step(const In& in, const Out& out, Ports_5bdc748b) override;

 private:
  float trim_ = 0.0F;  // deg
};

}  // namespace puffin
