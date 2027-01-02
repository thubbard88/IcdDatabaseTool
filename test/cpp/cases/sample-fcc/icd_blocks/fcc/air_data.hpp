// Block fcc/air_data. Generated from working copy on baseline 1.0. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"
#include "icd_blocks/fcc/air_data/altitude_monitor.hpp"
#include "icd_blocks/fcc/air_data/altitude_select.hpp"

namespace icd_blocks::fcc::air_data {

// Makes one altitude of the two air data units, and says when they do not agree. Ten times a second is enough for an altitude.
// High-level requirement FCC-HLR-01: Give one altitude from two air data units
// High-level requirement FCC-HLR-02: Find a disagreement of the air data
class Block final {
  struct In {
    const float& alt_left;  // ft
    const float& alt_right;  // ft
    const bool& on_ground;
  };
  struct Out {
    float& altitude;  // ft
  };

 public:
  struct Parts {
    ::icd_blocks::fcc::air_data::altitude_select::Block& altitude_select;
  };
  explicit Block(const Parts& parts);
  void init();
  void step(const In& in, const Out& out);

 private:
  struct Signals {
    float altitude{};
    bool differs{};
    bool disagree{};
  };
  struct Children {
    ::icd_blocks::fcc::air_data::altitude_monitor::Block altitude_monitor;
  };
  Parts parts_;
  Signals signals_{};
  Children children_{};
};

}  // namespace icd_blocks::fcc::air_data
