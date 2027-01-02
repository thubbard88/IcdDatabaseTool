// Made-up sample code of the Puffin P-212. The code of block fcc/air_data/altitude_select.
#pragma once

#include "icd_blocks/fcc/air_data/altitude_select.hpp"

namespace puffin {

class AltitudeSelect final : public icd_blocks::fcc::air_data::altitude_select::Block {
 public:
  void init() override;
  void step(const In& in, const Out& out, Ports_e1c05640) override;

 private:
  float held_ = 0.0F;  // ft. The last altitude on which both units agreed; 0 until there was one.
};

}  // namespace puffin
