// A class block: a wrong `step` with `override`. It must not compile.
#include "icd_blocks/exec/alt_filter.hpp"

class AltFilter final : public icd_blocks::exec::alt_filter::Block {
 public:
  void init() override {}
  void step(In& in, const Out& out, Ports_a88c18ec) override {
    out.altitude = in.value;
  }
};

void make() {}
