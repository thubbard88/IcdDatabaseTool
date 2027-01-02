// Runs the generated code of two logic blocks on rows of their traces, in test/fixtures/blocks/traces/logic.
#include <cstdint>
#include <iostream>

#include "icd_blocks/fault_monitor.hpp"
#include "icd_blocks/guard_overflow.hpp"

int main() {
  // a, b and reset, one row for each step of 0.5 s.
  const double rows[][3] = {{15, 10, 0}, {16, 10, 0}, {16, 10, 0}, {16, 10, 0}, {16, 10, 0}, {15, 10, 0},
                            {10, 16, 0}, {16, 10, 0}, {16, 10, 0}, {16, 10, 0}, {16, 10, 0}, {10, 10, 0}, {10, 10, 1}};
  icd_blocks::fault_monitor::Block monitor;
  // The second time shows that init() brings back the start.
  for (int time = 0; time < 2; ++time) {
    monitor.init();
    for (const auto& row : rows) {
      const double a = row[0], b = row[1];
      const bool reset = row[2] > 0;
      bool over_now = false, fault_out = false;
      monitor.step({a, b, reset}, {over_now, fault_out});
      std::cout << over_now << fault_out << ' ';
    }
    std::cout << '\n';
  }

  // 100 - (-100) does not fit into int8, and wraps around.
  icd_blocks::guard_overflow::Block guard;
  guard.init();
  const std::int8_t values[][2] = {{100, -100}, {-100, 100}, {-128, 1}, {60, -60}, {10, 5}};
  for (const auto& pair : values) {
    bool without = false, guarded = false;
    guard.step({pair[0], pair[1]}, {without, guarded});
    std::cout << without << guarded << ' ';
  }
  std::cout << '\n';
}
