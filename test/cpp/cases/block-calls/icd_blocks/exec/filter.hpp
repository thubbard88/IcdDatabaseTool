// Block exec/filter. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/filter/calls.hpp"

namespace icd_blocks::exec::filter {

class Block {
 protected:
  struct Ports_8d10b5b8 {};
  struct In {
    const std::int32_t& altitude;
  };
  struct Out {
    std::int32_t& smooth;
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
  virtual void step(const In& in, const Out& out, Ports_8d10b5b8) = 0;
};

}  // namespace icd_blocks::exec::filter
