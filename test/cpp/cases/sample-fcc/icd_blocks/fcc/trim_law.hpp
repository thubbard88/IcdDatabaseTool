// Block fcc/trim_law. Generated from working copy on baseline 1.0. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"

namespace icd_blocks::fcc::trim_law {

// Moves the pitch trim against the pitch rate. Slower at high speed, where the same trim does more.
// Low-level requirement FCC-LLR-031: On the ground the trim command is 0 deg
// Low-level requirement FCC-LLR-032: In flight the trim moves against the pitch rate, inside 15 deg
// High-level requirement FCC-HLR-04: Trim the aircraft in pitch
class Block {
 protected:
  struct Ports_5bdc748b {};
  struct In {
    const float& airspeed;  // kt
    const float& pitch_rate;  // deg/s
    const bool& on_ground;
  };
  struct Out {
    float& trim_command;  // deg
  };
  Block() = default;
  ~Block() = default;
  Block(const Block&) = default;
  Block& operator=(const Block&) = default;

 public:
  /** Seconds from one step of this block to the next. In the diagram it runs at 50 Hz. */
  static constexpr double kStepSeconds = 0.02;
  /** Hand code defines these two, with "final" on its class and "override" on each. */
  virtual void init() = 0;
  virtual void step(const In& in, const Out& out, Ports_5bdc748b) = 0;
};

}  // namespace icd_blocks::fcc::trim_law
