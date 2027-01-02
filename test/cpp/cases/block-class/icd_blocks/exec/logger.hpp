// Block exec/logger. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/filter/calls.hpp"

namespace icd_blocks::exec::logger {

class Block {
 protected:
  struct Ports_0b397996 {};
  struct In {
    ::icd_blocks::exec::filter::calls::Call_read_clock& read_clock;
  };
  struct Out {
    std::uint32_t& count;
  };
  Block() = default;
  ~Block() = default;
  Block(const Block&) = default;
  Block& operator=(const Block&) = default;

 public:
  /** Hand code defines these two, with "final" on its class and "override" on each. */
  virtual void init() = 0;
  virtual void step(const In& in, const Out& out, Ports_0b397996) = 0;
};

}  // namespace icd_blocks::exec::logger
