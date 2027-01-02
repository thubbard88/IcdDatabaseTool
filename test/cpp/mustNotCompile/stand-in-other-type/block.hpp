// STAND-IN, written by hand. It is not generated and it is not the form of a real interface header.
// Replace it by the header that the workbench generates (issue 433).
#pragma once

namespace standIn {

struct Input {
  int speed;
  bool enabled;
};

struct Output {
  int command;
  bool active;
};

void step(const Input& in, Output& out);

}  // namespace standIn
