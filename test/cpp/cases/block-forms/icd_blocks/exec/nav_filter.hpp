// Block exec/nav_filter. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/nav_filter/calls.hpp"

namespace icd_blocks::exec::nav_filter {

// Makes one state of all sources.
// Low-level requirement LLR-1: Filter the altitude
// High-level requirement HLR-1: Know the altitude
class Block {
 protected:
  struct Ports_3d148538 {};
  struct In {
    const double& pitch;  // deg
    const types::Queue& queue;
  };
  struct Out {
    double& baro_alt;  // ft
    types::NavState& nav_state;
  };
  Block() = default;
  ~Block() = default;
  Block(const Block&) = default;
  Block& operator=(const Block&) = default;

 public:
  /** Seconds from one step of this block to the next. In the diagram it runs at 100 Hz. */
  static constexpr double kStepSeconds = 0.01;
  /** Hand code defines these two, with "final" on its class and "override" on each. */
  virtual void init() = 0;
  virtual void step(const In& in, const Out& out, Ports_3d148538) = 0;
};

}  // namespace icd_blocks::exec::nav_filter
