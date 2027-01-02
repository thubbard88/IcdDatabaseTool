// Block exec/guidance/law. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/filter/calls.hpp"

namespace icd_blocks::exec::guidance::law {

class Block {
  struct Ports_552551bd {};
  struct In {
    const std::int32_t& value;
    const std::int32_t& previous;
    ::icd_blocks::exec::filter::calls::Call_read_clock& read_clock;
  };
  struct Out {
    std::int32_t& wanted;
  };

 public:
  Block() = delete;
  /** Hand code defines this. It keeps nothing between steps: what has to be kept is a class block. */
  static void step(const In& in, const Out& out, Ports_552551bd);
};

}  // namespace icd_blocks::exec::guidance::law
