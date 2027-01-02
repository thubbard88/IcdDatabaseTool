// Block fcc/air_data/altitude_select. Generated from working copy on baseline 1.0. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"

namespace icd_blocks::fcc::air_data::altitude_select {

// The mean of the two altitudes while they agree. While they differ, the last one that was good. After a disagreement, the higher one.
// Low-level requirement FCC-LLR-013: While they agree, the altitude is the mean of the two
// Low-level requirement FCC-LLR-014: While they differ, the altitude is held
// Low-level requirement FCC-LLR-015: After a disagreement, the altitude is the higher one
// High-level requirement FCC-HLR-01: Give one altitude from two air data units
class Block {
 protected:
  struct Ports_e1c05640 {};
  struct In {
    const float& alt_left;  // ft
    const float& alt_right;  // ft
    const bool& differs;
    const bool& disagree;
  };
  struct Out {
    float& altitude;  // ft
  };
  Block() = default;
  ~Block() = default;
  Block(const Block&) = default;
  Block& operator=(const Block&) = default;

 public:
  /** Seconds from one step of this block to the next. In the diagram it runs at 10 Hz. */
  static constexpr double kStepSeconds = 0.1;
  /** Hand code defines these two, with "final" on its class and "override" on each. */
  virtual void init() = 0;
  virtual void step(const In& in, const Out& out, Ports_e1c05640) = 0;
};

}  // namespace icd_blocks::fcc::air_data::altitude_select
