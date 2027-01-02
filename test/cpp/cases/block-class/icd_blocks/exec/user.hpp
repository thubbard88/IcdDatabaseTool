// Block exec/user. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/calls.hpp"
#include "icd_blocks/exec/filter/calls.hpp"

namespace icd_blocks::exec::user {

class Block {
  struct Ports_c646ca27 {};
  struct In {
    ::icd_blocks::exec::filter::calls::Call_read_clock& read_clock;
    ::icd_blocks::exec::calls::Call_beep& beep;
  };
  struct Out {
    std::uint64_t& time;
  };

 public:
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, Ports_c646ca27);
};

}  // namespace icd_blocks::exec::user
