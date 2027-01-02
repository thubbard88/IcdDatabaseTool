// The hand code of the code blocks of block-handles, written by hand: the providers, the callers, and what is outside.
#pragma once

#include <cstdint>

#include "icd_blocks/exec.hpp"
#include "queue/handle.hpp"

/** Provides two calls and makes two. It keeps the handle that it got, and how often it was read. */
class Keeper final : public icd_blocks::exec::stage::keeper::Block,
                     public icd_blocks::exec::stage::keeper::calls::Call_read,
                     public icd_blocks::exec::stage::keeper::calls::Call_poke {
 public:
  void init() override;
  void step(const In& in, const Out& out, Ports_fe6e64f2) override;
  bool read(const std::int32_t& scale, std::uint64_t& ticks) override;
  std::int32_t poke(const std::int32_t& value) override;

 private:
  std::uint64_t reads_ = 0;
  std::int32_t pokes_ = 0;
};

class Relay final : public icd_blocks::exec::relay::Block {
 public:
  void init() override;
  void step(const In& in, const Out& out, Ports_686631af) override;
};

class Echo final : public icd_blocks::exec::echo::Block, public icd_blocks::exec::echo::calls::Call_ping {
 public:
  void init() override;
  void step(const In& in, const Out& out, Ports_fd65774d) override;
  void ping(const icd_blocks::types::Mode& mode) override;

 private:
  std::int32_t pings_ = 0;
};

/** The call that leaves the program. */
class Horn final : public icd_blocks::exec::calls::Call_beep {
 public:
  void beep(const std::int32_t& count) override;
};
