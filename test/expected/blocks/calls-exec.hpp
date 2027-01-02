// Block exec. Generated from a test. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/exec/modes.hpp"
#include "icd_blocks/exec/monitor.hpp"
#include "icd_blocks/exec/nav_filter.hpp"
#include "icd_blocks/exec/nav_filter/calls.hpp"

namespace icd_blocks::exec {

class Block final {
 public:
  struct Inputs {
    double pitch{};  // deg; signal [Calibrated Airspeed] (ICD-SIG-0611, ICD-MSG-0142) of ADC-1
  };
  struct Outputs {
    bool alarm{};
  };
  struct Parts {
    ::icd_blocks::exec::nav_filter::Block& nav_filter;
    ::icd_blocks::exec::nav_filter::calls::Call_read_clock& nav_filter_read_clock;
  };
  explicit Block(const Parts& parts);
  /** True once the memory of a chart in here, on any level, held no state of it, until init() is called. Ask it after each step. */
  bool stateFault() const;
  void init();
  void step(const Inputs& in, Outputs& out);

 private:
  struct Signals {
    bool alarm{};
    double baro_alt = 0.0;
    types::Mode mode = types::Mode::Standby;
    types::NavState nav_state{};
  };
  struct Children {
    ::icd_blocks::exec::monitor::Block monitor;
    ::icd_blocks::exec::modes::Block modes;
  };
  struct Last {
    double baro_alt = 0.0;
  };
  struct Counters {
    std::uint32_t monitor = 1;
  };
  Parts parts_;
  Signals signals_{};
  Children children_{};
  Last last_{};
  Counters counters_{};
};

}  // namespace icd_blocks::exec
