// The types of the blocks. Generated from working copy on baseline B1. Do not edit.
#pragma once

#include <cstdint>
#include <type_traits>
#include "queue/handle.hpp"

namespace icd_blocks::types {

using Handle = ::queue::Handle;
static_assert(std::is_default_constructible_v<types::Handle> && std::is_copy_assignable_v<types::Handle>, "Handle needs a default constructor and copy assignment");

enum class Mode : std::uint8_t {
  Standby = 0,
  Active = 1,
};

}  // namespace icd_blocks::types
