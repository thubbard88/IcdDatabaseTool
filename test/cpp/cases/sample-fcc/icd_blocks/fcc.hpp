// Block fcc. Generated from working copy on baseline 1.0. Do not edit.
#pragma once

#include <cstdint>
#include "icd_blocks/types.hpp"
#include "icd_blocks/fcc/air_data.hpp"
#include "icd_blocks/fcc/takeoff_phase.hpp"
#include "icd_blocks/fcc/trim_law.hpp"

namespace icd_blocks::fcc {

// The software of one flight control computer. Both channels, FCC-A and FCC-B, run it. Only a part of the computer is drawn: air data, autofeather, pitch trim and torque limit.
// High-level requirement FCC-HLR-01: Give one altitude from two air data units
// High-level requirement FCC-HLR-02: Find a disagreement of the air data
// High-level requirement FCC-HLR-03: Feather the propeller of a failed engine at takeoff
// High-level requirement FCC-HLR-04: Trim the aircraft in pitch
// High-level requirement FCC-HLR-05: Keep the engines inside their torque limit
class Block final {
 public:
  struct Inputs {
    float alt_left{};  // ft; signal [Pressure Altitude] (ICD-SIG-290698, ICD-MSG-666183)
    float alt_right{};  // ft; signal [Pressure Altitude] (ICD-SIG-290698, ICD-MSG-793942)
    float airspeed{};  // kt; signal [Computed Airspeed] (ICD-SIG-601160, ICD-MSG-666183)
    float air_temp{};  // degC; signal [Static Air Temperature] (ICD-SIG-813672, ICD-MSG-666183)
    float pitch_rate{};  // deg/s; signal [Pitch Rate] (ICD-SIG-643095)
    float torque_left{};  // %; signal [ENG_L_DATA Torque] (ICD-SIG-954362)
    float torque_right{};  // %; signal [ENG_R_DATA Torque] (ICD-SIG-791698)
    bool on_ground{};  // discrete [Weight On Wheels] (ICD-DSC-496532) of FCC-A; discrete [Weight On Wheels B] (ICD-DSC-978872) of FCC-B
  };
  struct Outputs {
    float pitch_trim{};  // deg; signal [Pitch Trim Command] (ICD-SIG-940009)
    float torque_limit{};  // %; signal [Torque Limit] (ICD-SIG-942284)
    bool feather_arm{};  // signal [Autofeather Arm] (ICD-SIG-401688)
  };
  struct Parts {
    ::icd_blocks::fcc::air_data::Block::Parts air_data;
    ::icd_blocks::fcc::trim_law::Block& trim_law;
  };
  explicit Block(const Parts& parts);
  /** True once the memory of a chart in here, on any level, held no state of it, until init() is called. Ask it after each step. */
  bool stateFault() const;
  void init();
  void step(const Inputs& in, Outputs& out);

 private:
  struct Signals {
    float altitude{};
    bool feather_arm{};
    float limit{};
    float trim_command{};
  };
  struct Children {
    ::icd_blocks::fcc::air_data::Block air_data;
    ::icd_blocks::fcc::takeoff_phase::Block takeoff_phase;
  };
  struct Counters {
    std::uint32_t air_data = 0;
    std::uint32_t torque_schedule = 0;
  };
  Parts parts_;
  Signals signals_{};
  Children children_;
  Counters counters_{};
};

}  // namespace icd_blocks::fcc
