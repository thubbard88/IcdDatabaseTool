// The corrected twin of wrong.cpp. It must compile.
#include "icd_blocks/exec/alt_filter.hpp"

class AltFilter final : public icd_blocks::exec::alt_filter::Block {
 public:
  void init() override {}
  void step(const In& in, const Out& out, Ports_a88c18ec) override {
    out.altitude = in.value;
  }
};

void make() { AltFilter made; made.init(); }
