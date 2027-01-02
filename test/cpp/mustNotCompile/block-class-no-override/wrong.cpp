// A class block: a wrong `step` without `override`. No object of the class is made. It must not compile.
#include "icd_blocks/exec/alt_filter.hpp"

class AltFilter : public icd_blocks::exec::alt_filter::Block {
 public:
  void init() override {}
  void step(In& in, const Out& out, Ports_a88c18ec) { out.altitude = in.value; }
};
