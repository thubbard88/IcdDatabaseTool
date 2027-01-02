// Ten steps of the program, then init() and three steps more, which have to be the first three again. Then a chart with a damaged state.
#include <cstdint>
#include <iostream>

#include "hand.hpp"

// Opens the private blocks of a parent, and the state of a chart, for this test only: an explicit instantiation may name them.
template <typename Tag, auto Member>
struct Open {
  friend auto& inside(Tag, typename Tag::Of& of) { return of.*Member; }
};
struct Root {
  using Of = icd_blocks::exec::Block;
  friend auto& inside(Root, Of&);
};
struct Guidance {
  using Of = icd_blocks::exec::guidance::Block;
  friend auto& inside(Guidance, Of&);
};
struct Limit {
  using Of = icd_blocks::exec::guidance::limit::Block;
  friend auto& inside(Limit, Of&);
};
template struct Open<Root, &icd_blocks::exec::Block::children_>;
template struct Open<Guidance, &icd_blocks::exec::guidance::Block::children_>;
template struct Open<Limit, &icd_blocks::exec::guidance::limit::Block::state_>;

static void damage(icd_blocks::exec::guidance::Block& guidance) {
  inside(Limit{}, inside(Guidance{}, guidance).limit) = static_cast<icd_blocks::exec::guidance::limit::Block::State>(99);
}

int main() {
  Filter filter;
  icd_blocks::exec::Block program{{filter, filter}};
  icd_blocks::exec::Block::Outputs out;
  auto run = [&](std::int32_t steps) {
    for (step_now = 1; step_now <= steps; ++step_now) {
      program.step({20 * step_now}, out);
      std::cout << step_now << " out " << out.alarm << ' ' << out.active << '\n';
    }
  };
  run(10);
  program.init();
  std::cout << "init\n";
  run(3);

  // The memory of the chart two levels down is damaged after step 4. The chart runs at steps 2, 4, 6 and 8, so step 6 finds it.
  program.init();
  for (step_now = 1; step_now <= 8; ++step_now) {
    program.step({20 * step_now}, out);
    std::cout << step_now << " fault " << program.stateFault() << '\n';
    if (step_now == 4) damage(inside(Root{}, program).guidance);
  }
  program.init();
  std::cout << "init fault " << program.stateFault() << '\n';
}
