#include "hand.hpp"

#include <iostream>

#include "icd_blocks/exec/sink.hpp"
#include "icd_blocks/exec/source.hpp"

void Keeper::init() {
  reads_ = 0;
  pokes_ = 0;
}

void Keeper::step(const In& in, const Out& out, Ports_fe6e64f2) {
  std::cout << "keeper holds " << in.queue.number() << '\n';
  in.ping.ping(in.queue.number() % 2 == 0 ? icd_blocks::types::Mode::Standby : icd_blocks::types::Mode::Active);
  in.beep.beep(in.queue.number());
  out.queue_out = queue::Handle::open(in.queue.number() + 100);
}

bool Keeper::read(const std::int32_t& scale, std::uint64_t& ticks) {
  ++reads_;
  ticks = reads_ * static_cast<std::uint64_t>(scale);
  return reads_ % 2 == 0;
}

std::int32_t Keeper::poke(const std::int32_t& value) {
  pokes_ += value;
  return pokes_;
}

void Relay::init() {}

void Relay::step(const In& in, const Out&, Ports_686631af) {
  std::uint64_t ticks = 0;
  const bool even = in.read.read(10, ticks);
  std::cout << "relay sees " << in.made.number() << ", read " << even << ' ' << ticks << '\n';
}

void Echo::init() { pings_ = 0; }

void Echo::step(const In& in, const Out&, Ports_fd65774d) {
  std::uint64_t ticks = 0;
  const bool even = in.read.read(1000, ticks);
  std::cout << "echo read " << even << ' ' << ticks << ", pinged " << pings_ << '\n';
}

void Echo::ping(const icd_blocks::types::Mode& mode) {
  ++pings_;
  std::cout << "echo.ping " << static_cast<int>(mode) << '\n';
}

void Horn::beep(const std::int32_t& count) { std::cout << "beep " << count << '\n'; }

namespace icd_blocks::exec {

void source::Block::step(const In& in, const Out& out, Ports_646b721c) { out.made = queue::Handle::open(in.seed); }

void sink::Block::step(const In& in, const Out& out, Ports_38e8eef8) {
  std::uint64_t ticks = 0;
  in.read.read(1, ticks);
  std::cout << "sink holds " << in.queue.number() << ", unused " << in.unused.number() << ", read " << ticks << '\n';
  out.total = in.queue.number();
}

}  // namespace icd_blocks::exec
