// Block exec/filter. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/filter/calls.hpp"

namespace icd_blocks::exec::filter {

class Block {
 protected:
  struct Ports_ac5e4868 {};
  struct In {
    const double& altitude;  // ft
    const types::Handle& queue;
  };
  struct Out {
    double& smooth;  // ft
  };
  Block() = default;
  ~Block() = default;
  Block(const Block&) = default;
  Block& operator=(const Block&) = default;

 public:
  /** Hand code defines these two, with "final" on its class and "override" on each. */
  virtual void init() = 0;
  virtual void step(const In& in, const Out& out, Ports_ac5e4868) = 0;
};

}  // namespace icd_blocks::exec::filter
