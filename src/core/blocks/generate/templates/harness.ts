/** The files of the test harness of a block (#437). The lines that depend on the block are made in ../harness.ts. */

/** icd_blocks_test/harness.hpp: what all harnesses share. It compares values, runs the cases and writes the report. */
export const SUPPORT_TEMPLATE = `{{ banner }}
#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <type_traits>
#include <vector>

#if defined(__FAST_MATH__) || (defined(__FINITE_MATH_ONLY__) && __FINITE_MATH_ONLY__)
#error "Compile the tests without -ffast-math and -ffinite-math-only: with them a NaN can pass as any number."
#endif

namespace icd_test {

/** An out port that a step does not look at. */
struct Unchecked {};
constexpr Unchecked unchecked{};
/** Asks that a NaN that was expected is met by a NaN. Without it a NaN is never equal. */
struct NanEqual {};
constexpr NanEqual nanEqual{};

/** How close a float or a double has to be. */
struct Tolerance {
  double by;
  bool nan;
};

/** What is wrong in one step. */
struct Findings {
  std::size_t step = 0;
  std::vector<std::string> all;
  void add(const std::string& where, const std::string& what) {
    all.push_back("step " + std::to_string(step) + ", " + where + ": " + what);
  }
};

inline std::string text(bool v) { return v ? "true" : "false"; }
template <class T, std::enable_if_t<std::is_integral_v<T> && std::is_signed_v<T>, int> = 0>
std::string text(T v) { return std::to_string(static_cast<long long>(v)); }
template <class T, std::enable_if_t<std::is_integral_v<T> && std::is_unsigned_v<T> && !std::is_same_v<T, bool>, int> = 0>
std::string text(T v) { return std::to_string(static_cast<unsigned long long>(v)); }
inline std::string text(double v) {
  char buffer[40];
  std::snprintf(buffer, sizeof buffer, "%.17g", v);
  return buffer;
}
inline std::string text(float v) {
  char buffer[40];
  std::snprintf(buffer, sizeof buffer, "%.9g", static_cast<double>(v));
  return buffer;
}

/** Compares one value. The harness of a block says how for its structs and enumerations. */
template <class T, class Enable = void>
struct Compare {
  static void same(Findings& found, const std::string& where, const T& got, const T& want, const Tolerance&) {
    if (!(got == want)) found.add(where, "got " + text(got) + ", expected " + text(want));
  }
};

template <class T>
struct Compare<T, std::enable_if_t<std::is_floating_point_v<T>>> {
  static void same(Findings& found, const std::string& where, const T& got, const T& want, const Tolerance& t) {
    if (!(t.by >= 0.0) || std::isinf(t.by)) {
      found.add(where, "the tolerance " + text(t.by) + " is not a number from 0 on");
      return;
    }
    if (got == want) return;
    if (t.nan && std::isnan(got) && std::isnan(want)) return;
    if (std::fabs(static_cast<double>(got) - static_cast<double>(want)) <= t.by) return;
    found.add(where, "got " + text(got) + ", expected " + text(want) + (t.by > 0.0 ? " within " + text(t.by) : ""));
  }
};

template <class T, std::size_t N>
struct Compare<std::array<T, N>, void> {
  static void same(Findings& found, const std::string& where, const std::array<T, N>& got, const std::array<T, N>& want, const Tolerance& t) {
    for (std::size_t i = 0; i < N; ++i) Compare<T>::same(found, where + "[" + std::to_string(i) + "]", got[i], want[i], t);
  }
};

template <class T>
void same(Findings& found, const std::string& where, const T& got, const T& want, const Tolerance& t) {
  Compare<T>::same(found, where, got, want, t);
}

/** How a value is written in a case. The harness of a block says it for its structs: with every member. */
template <class T>
struct Written {
  using type = T;
  static const T& of(const T& v) { return v; }
};
template <class T>
using Asked = typename Written<T>::type;

/** An array inside a struct: every element has to be written. */
template <class T, std::size_t N>
struct Written<std::array<T, N>> {
  struct AllElements {
    template <std::size_t M>
    AllElements(const Asked<T> (&v)[M]) {
      static_assert(M == N, "write every element of the array");
      for (std::size_t i = 0; i < M && i < N; ++i) value[i] = Written<T>::of(v[i]);
    }
    template <class U, std::enable_if_t<std::is_same_v<U, std::array<T, N>>, int> = 0>
    AllElements(const U& whole) : value(whole) {}
    std::array<T, N> value{};
  };
  using type = AllElements;
  static const std::array<T, N>& of(const AllElements& v) { return v.value; }
};

/** The value of one in port in one step. Tag is the port, so that the values of two ports cannot change places. */
template <class T, class Tag>
struct Value {
  explicit Value(const Asked<T>& v) : value(Written<T>::of(v)) {}
  T value;
};

/** An array: every element has to be written, or all(). */
template <class T, std::size_t N, class Tag>
struct Value<std::array<T, N>, Tag> {
  template <std::size_t M>
  explicit Value(const Asked<T> (&v)[M]) {
    static_assert(M == N, "write every element of the array, or use all()");
    for (std::size_t i = 0; i < M && i < N; ++i) value[i] = Written<T>::of(v[i]);
  }
  static Value all(const Asked<T>& v) {
    Value out;
    out.value.fill(Written<T>::of(v));
    return out;
  }
  std::array<T, N> value{};

 private:
  Value() = default;
};

/** What is expected of one out port that is compared exactly: {value}, or {unchecked}. */
template <class T, class Tag>
struct Exact {
  explicit Exact(const Asked<T>& v) : value(Written<T>::of(v)) {}
  explicit Exact(Unchecked) : checked(false) {}
  T value{};
  bool checked = true;
  Tolerance tolerance{0.0, false};
};

/** With floats or doubles in it: {value}, {value, tolerance}, {value, tolerance, nanEqual}, or {unchecked}. */
template <class T, class Tag>
struct Near {
  explicit Near(const Asked<T>& v, double by = 0.0) : value(Written<T>::of(v)), tolerance{by, false} {}
  Near(const Asked<T>& v, double by, NanEqual) : value(Written<T>::of(v)), tolerance{by, true} {}
  explicit Near(Unchecked) : checked(false) {}
  T value{};
  bool checked = true;
  Tolerance tolerance{0.0, false};
};

template <class T, std::size_t N, class Tag>
struct Exact<std::array<T, N>, Tag> {
  template <std::size_t M>
  explicit Exact(const Asked<T> (&v)[M]) {
    static_assert(M == N, "write every element of the array, or use all()");
    for (std::size_t i = 0; i < M && i < N; ++i) value[i] = Written<T>::of(v[i]);
  }
  explicit Exact(Unchecked) : checked(false) {}
  static Exact all(const Asked<T>& v) {
    Exact out{unchecked};
    out.checked = true;
    out.value.fill(Written<T>::of(v));
    return out;
  }
  std::array<T, N> value{};
  bool checked = true;
  Tolerance tolerance{0.0, false};
};

template <class T, std::size_t N, class Tag>
struct Near<std::array<T, N>, Tag> {
  template <std::size_t M>
  explicit Near(const Asked<T> (&v)[M], double by = 0.0) : tolerance{by, false} { take(v); }
  template <std::size_t M>
  Near(const Asked<T> (&v)[M], double by, NanEqual) : tolerance{by, true} { take(v); }
  explicit Near(Unchecked) : checked(false) {}
  static Near all(const Asked<T>& v, double by = 0.0) {
    Near out{unchecked};
    out.checked = true;
    out.value.fill(Written<T>::of(v));
    out.tolerance.by = by;
    return out;
  }
  std::array<T, N> value{};
  bool checked = true;
  Tolerance tolerance{0.0, false};

 private:
  template <std::size_t M>
  void take(const Asked<T> (&v)[M]) {
    static_assert(M == N, "write every element of the array, or use all()");
    for (std::size_t i = 0; i < M && i < N; ++i) value[i] = Written<T>::of(v[i]);
  }
};

template <class Port, class T>
void check(Findings& found, const char* where, const T& got, const Port& want) {
  if (want.checked) same(found, where, got, want.value, want.tolerance);
}

/** The block must leave its in ports as they are. */
template <class T>
void unchanged(Findings& found, const char* port, const T& now, const T& given) {
  same(found, "in port " + std::string(port) + ", which the block must not change", now, given, Tolerance{0.0, true});
}

/** The cases of one requirement. */
template <class Case>
struct Requirement {
  const char* id;
  const char* title;
  /** Called after the old report is gone, so that a file of cases that stops the program leaves none. */
  std::vector<Case> (*cases)();
};

enum class State { passed, failed, notRun };

struct Done {
  std::string requirement;
  std::string name;
  State state;
  std::string why;
};

/** What one case gives. \`checked\`: whether it looked at any value. */
struct Ran {
  bool checked = false;
  std::vector<std::string> wrong;
};

/** A text as XML takes it: a byte that is no part of UTF-8, and a sign that XML has no place for, becomes "?". */
inline std::string xml(const std::string& in) {
  std::string out;
  for (std::size_t i = 0; i < in.size();) {
    const auto byte = [&in](std::size_t at) { return at < in.size() ? static_cast<unsigned char>(in[at]) : 0u; };
    const unsigned c = byte(i);
    if (c < 0x80) {
      if (c == '&') out += "&amp;";
      else if (c == '<') out += "&lt;";
      else if (c == '>') out += "&gt;";
      else if (c == '"') out += "&quot;";
      else if (c == '\\'') out += "&apos;";
      else if (c == '\\n') out += "&#10;";
      else if (c == '\\r') out += "&#13;";
      else if (c == '\\t') out += "&#9;";
      else out += c < 0x20 ? '?' : static_cast<char>(c);
      ++i;
      continue;
    }
    const std::size_t length = c >= 0xC2 && c <= 0xDF ? 2 : c >= 0xE0 && c <= 0xEF ? 3 : c >= 0xF0 && c <= 0xF4 ? 4 : 0;
    const unsigned second = byte(i + 1);
    bool good = length != 0 && !(c == 0xE0 && second < 0xA0) && !(c == 0xED && second > 0x9F) && !(c == 0xF0 && second < 0x90) && !(c == 0xF4 && second > 0x8F);
    for (std::size_t n = 1; good && n < length; ++n) good = (byte(i + n) & 0xC0) == 0x80;
    if (good && c == 0xEF && second == 0xBF && byte(i + 2) >= 0xBE) good = false;
    if (good) out.append(in, i, length);
    else out += '?';
    i += good ? length : 1;
  }
  return out;
}

inline std::string report(const std::string& block, const std::vector<Done>& all, const std::string& notCompared) {
  std::size_t failed = 0;
  std::size_t notRun = 0;
  for (const Done& d : all) {
    if (d.state == State::failed) ++failed;
    if (d.state == State::notRun) ++notRun;
  }
  std::string dotted = block;
  for (char& c : dotted)
    if (c == '/') c = '.';
  std::ostringstream out;
  const std::string counts = "tests=\\"" + std::to_string(all.size()) + "\\" failures=\\"" + std::to_string(failed) + "\\" errors=\\"0\\" skipped=\\"" + std::to_string(notRun) + "\\"";
  out << "<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>\\n<testsuites " << counts << ">\\n  <testsuite name=\\"" << xml(block) << "\\" " << counts << ">\\n";
  if (!notCompared.empty()) out << "    <properties>\\n      <property name=\\"not-compared\\" value=\\"" << xml(notCompared) << "\\"/>\\n    </properties>\\n";
  for (const Done& d : all) {
    out << "    <testcase classname=\\"" << xml(dotted) << "\\" name=\\"" << xml(d.requirement.empty() ? d.name : d.requirement + ": " + d.name) << "\\" time=\\"0\\">\\n";
    if (!d.requirement.empty())
      out << "      <properties>\\n        <property name=\\"requirement\\" value=\\"" << xml(d.requirement) << "\\"/>\\n      </properties>\\n";
    if (d.state == State::failed) out << "      <failure message=\\"" << xml(d.why) << "\\"/>\\n";
    if (d.state == State::notRun) out << "      <skipped message=\\"" << xml(d.why) << "\\"/>\\n";
    out << "    </testcase>\\n";
  }
  out << "  </testsuite>\\n</testsuites>\\n";
  return out.str();
}

/** The report while the cases run. It stays when the program ends in the middle: a missing report is easily not seen. */
inline std::string unfinished(const std::string& block, const std::string& at) {
  const std::string counts = "tests=\\"1\\" failures=\\"0\\" errors=\\"1\\" skipped=\\"0\\"";
  return "<?xml version=\\"1.0\\" encoding=\\"UTF-8\\"?>\\n<testsuites " + counts + ">\\n  <testsuite name=\\"" + xml(block) + "\\" " + counts + ">\\n    <testcase classname=\\"" + xml(block) + "\\" name=\\"" + xml(at) +
         "\\" time=\\"0\\">\\n      <error message=\\"The test ended in the middle, here: the program stopped or did not return. No case of this block has a result.\\"/>\\n    </testcase>\\n  </testsuite>\\n</testsuites>\\n";
}

inline bool write(const std::string& to, const std::string& what) {
  if (to.empty()) return true;
  std::ofstream file(to, std::ios::binary);
  file << what;
  file.close();
  if (!file) std::cerr << "The report cannot be written to " << to << ".\\n";
  return !file.fail();
}

/** True while cases run. Code under test that calls exit(0) would otherwise look like a test that passed. */
inline bool running = false;
inline void atExit() {
  if (!running) return;
  std::cout.flush();
  std::cerr << "The program was ended in the middle of the test.\\n";
  std::_Exit(1);
}

/** What the program is asked for by its arguments and by its environment. */
struct Options {
  std::string to;
  bool allTested = false;
  /** False for an option that it does not know. */
  bool read(int argc, char** argv) {
    if (const char* env = std::getenv("XML_OUTPUT_FILE")) to = env;
    const char* all = std::getenv("ICD_BLOCKS_ALL_TESTED");
    allTested = all != nullptr && std::strcmp(all, "") != 0 && std::strcmp(all, "0") != 0;
    for (int i = 1; i < argc; ++i) {
      if (std::strcmp(argv[i], "--all-tested") == 0) {
        allTested = true;
      } else if (std::strcmp(argv[i], "--junit") == 0 && i + 1 < argc) {
        to = argv[++i];
      } else {
        std::cerr << "The options are --junit <file> and --all-tested.\\n";
        return false;
      }
    }
    return true;
  }
};

/** What was not run counts as failed, where it was asked that all is tested. */
inline void countAsFailed(Done& d) {
  d.state = State::failed;
  d.why += " It counts as failed, as it was asked that all is tested.";
}

inline void print(const Done& d) {
  const char* word = d.state == State::passed ? "passed " : d.state == State::failed ? "FAILED " : "NOT RUN";
  std::cout << word << "  " << (d.requirement.empty() ? "" : d.requirement + ": ") << d.name << '\\n';
  if (!d.why.empty()) std::cout << "         " << d.why << '\\n';
  // The next case can stop the program.
  std::cout.flush();
}

/** A requirement of a block whose test cannot run yet. */
struct Untested {
  const char* id;
  const char* title;
};

/**
 * The whole test of a block whose hand code is not there yet. Nothing is run and nothing passes: each requirement is reported
 * as not run. Where all has to be tested it fails, also for a block that owns no requirement.
 */
inline int notWritten(const char* block, const std::vector<Untested>& all, const char* why, int argc, char** argv) {
  Options asked;
  if (!asked.read(argc, argv)) return 2;
  std::vector<Done> done;
  for (const Untested& r : all) done.push_back(Done{r.id, r.title[0] ? r.title : r.id, State::notRun, why});
  if (all.empty()) done.push_back(Done{"", "no case", State::notRun, why});
  for (Done& d : done) {
    if (asked.allTested) countAsFailed(d);
    print(d);
  }
  std::cout << block << ": nothing was tested.\\n";
  if (!write(asked.to, report(block, done, ""))) return 2;
  return asked.allTested ? 1 : 0;
}

/**
 * Runs all cases, prints what came out, and writes the JUnit file to --junit <file> or XML_OUTPUT_FILE. Exit code: 1 when a
 * case failed, 2 when the report cannot be written or the arguments are wrong. A case that was not run changes no exit code,
 * but with --all-tested, or ICD_BLOCKS_ALL_TESTED=1 in the environment, one of a requirement counts as failed.
 */
template <class Case, class Run>
int run(const char* block, const std::vector<Requirement<Case>>& all, Run runCase, const char* notCompared, int argc, char** argv) {
  Options asked;
  if (!asked.read(argc, argv)) return 2;
  const std::string& to = asked.to;
  const bool allTested = asked.allTested;
  // A report of an earlier run must not stay when this one ends in the middle.
  if (!write(to, unfinished(block, "before the first case"))) return 2;
  // Bazel fails a test that leaves this file, also one that ended with std::_Exit(0).
  const char* early = std::getenv("TEST_PREMATURE_EXIT_FILE");
  if (early != nullptr) std::ofstream(early) << "The test ended in the middle.\\n";
  running = true;
  std::atexit(atExit);

  std::vector<Done> done;
  const auto add = [&done, allTested](Done d) {
    if (allTested && d.state == State::notRun && !d.requirement.empty()) countAsFailed(d);
    print(d);
    done.push_back(d);
  };
  std::string untested;
  std::size_t without = 0;
  for (const Requirement<Case>& r : all) {
    bool tested = false;
    if (!write(to, unfinished(block, std::string(r.id) + ": its file of cases"))) return 2;
    const std::vector<Case> cases = r.cases();
    std::vector<std::string> names;
    for (const Case& c : cases) {
      // Readers of the report take two results with one name for one.
      std::string name = c.name;
      for (int n = 2; std::find(names.begin(), names.end(), name) != names.end(); ++n) name = std::string(c.name) + " (" + std::to_string(n) + ")";
      names.push_back(name);
      Done d{r.id, name, State::notRun, ""};
      if (c.steps.empty()) {
        d.why = "Not run: the case has no step.";
      } else {
        if (!write(to, unfinished(block, d.requirement + ": " + d.name))) return 2;
        const Ran ran = runCase(c);
        tested = tested || ran.checked || !ran.wrong.empty();
        if (!ran.wrong.empty()) {
          d.state = State::failed;
          for (const std::string& w : ran.wrong) d.why += (d.why.empty() ? "" : "\\n") + w;
        } else if (ran.checked) {
          d.state = State::passed;
        } else {
          d.why = "Not run: no step of the case checks a value.";
        }
      }
      add(d);
    }
    if (cases.empty()) add(Done{r.id, r.title[0] ? r.title : r.id, State::notRun, "Not run: this requirement has no case."});
    if (!tested) {
      untested += (untested.empty() ? "" : ", ") + std::string(r.id);
      ++without;
    }
  }
  if (all.empty()) add(Done{"", "no case", State::notRun, "Not run: this block owns no low-level requirement, so it has no case."});
  running = false;

  std::size_t passed = 0;
  std::size_t failed = 0;
  for (const Done& d : done) {
    if (d.state == State::passed) ++passed;
    if (d.state == State::failed) ++failed;
  }
  std::cout << block << ": " << passed << " passed, " << failed << " failed, " << done.size() - passed - failed << " not run.\\n";
  if (without != 0) {
    std::cout << "Requirements without a result: " << without << " of " << all.size() << ": " << untested << ".\\n";
    if (!allTested) std::cout << "That does not fail this run. With --all-tested, or ICD_BLOCKS_ALL_TESTED=1 in the environment, it does.\\n";
  }
  if (notCompared[0]) std::cout << "Not compared: " << notCompared << ".\\n";
  if (!write(to, report(block, done, notCompared))) return 2;
  if (early != nullptr) std::remove(early);
  return failed ? 1 : 0;
}

}  // namespace icd_test
`;

/** <block>_test.hpp: what a case is made of. The files of cases include it. */
export const TYPES_HEADER_TEMPLATE = `{{ banner }}
#pragma once

#include "icd_blocks_test/harness.hpp"
#include "{{ header }}"
{% for c in helpers %}

{% for l in c.lines %}
{{ l }}
{% endfor %}
{% endfor %}

namespace {{ namespace }} {

namespace types = ::icd_blocks::types;
{% if tags %}

/** One for each port. */
namespace tags {
{% for t in tags %}
struct {{ t }};
{% endfor %}
}  // namespace tags
{% endif %}
{% if ins %}

namespace in {
{% for l in ins %}
{{ l }}
{% endfor %}
}  // namespace in
{% endif %}
{% if outs %}

namespace out {
{% for l in outs %}
{{ l }}
{% endfor %}
}  // namespace out
{% endif %}

/** The values of all in ports in one step, in this order. */
struct Inputs {
{% for l in inputs %}
{{ l }}
{% endfor %}
};

/** What is expected of the out ports after one step, in this order. */
struct Expected {
{% for l in expected %}
{{ l }}
{% endfor %}
};

/** One call of the block. \`check\`, where given, is a function of yours that says whether the step was right. */
struct Step {
  Step(const Inputs& inputs, const Expected& expected, bool (*checkAfter)() = nullptr) : in(inputs), out(expected), check(checkAfter) {}
  Inputs in;
  Expected out;
  bool (*check)();
};

/** init() comes before the first step. */
struct Case {
  const char* name;
  std::vector<Step> steps;
};

}  // namespace {{ namespace }}
`;

/** <block>_test.cpp: calls the block once for each step, and compares. */
export const RUNNER_TEMPLATE = `{{ banner }}
{% for i in includes %}
#include "{{ i }}"
{% endfor %}
{% if notYet %}

{{ notYet.when }}
/** Hand code that the test needs is not there yet. So nothing is run, and nothing counts as passed. */
int main(int argc, char** argv) {
  const std::vector<::icd_test::Untested> all{
{% for r in requirements %}
      {"{{ r.id }}", "{{ r.title }}"},
{% endfor %}
  };
{% for l in notYet.why %}
{{ l }}
{% endfor %}
  return ::icd_test::notWritten("{{ block }}", all, why, argc, argv);
}
#else
{% endif %}
{% for i in cases %}
#include "{{ i }}"
{% endfor %}

namespace {{ namespace }} {
namespace {

/** The variables of the ports. An out port that the block does not write in a step keeps its value. */
struct Held {
{% for l in held %}
{{ l }}
{% endfor %}
};

/** Every in port to its first value. */
void start(Held& held) {
{% for l in start %}
{{ l }}
{% endfor %}
}

void callOnce({{ parameters }}) {
{% for l in call %}
{{ l }}
{% endfor %}
}

::icd_test::Ran runCase(const Case& c) {
{% for l in make %}
{{ l }}
{% endfor %}
  Held held{};
  start(held);
  ::icd_test::Ran ran;
  ::icd_test::Findings found;
  for (const Step& step : c.steps) {
    ++found.step;
{% for l in take %}
{{ l }}
{% endfor %}
    callOnce({{ arguments }});
{% for l in unchanged %}
{{ l }}
{% endfor %}
{% for l in compare %}
{{ l }}
{% endfor %}
    if (step.check != nullptr) {
      ran.checked = true;
      if (!step.check()) found.add("check", "your function says that the step is wrong");
    }
  }
  ran.wrong = found.all;
  return ran;
}

}  // namespace
}  // namespace {{ namespace }}

int main(int argc, char** argv) {
  using namespace {{ namespace }};
  const std::vector<::icd_test::Requirement<Case>> all{
{% for r in requirements %}
      {"{{ r.id }}", "{{ r.title }}", {{ r.cases }}},
{% endfor %}
  };
  return ::icd_test::run("{{ block }}", all, runCase, "{{ notCompared }}", argc, argv);
}
{% if notYet %}
#endif
{% endif %}
`;

/** A file of cases. Written once: from then on it belongs to the team. */
export const CASES_TEMPLATE = `{% for l in comments %}
{{ l }}
{% endfor %}
#pragma once

#include "{{ header }}"

namespace {{ namespace }} {

inline std::vector<Case> {{ name }}() {
  return {
{% for c in cases %}
      {"{{ c.name }}", {
{% for l in c.lines %}
{{ l }}
{% endfor %}
      }},
{% endfor %}
  };
}

}  // namespace {{ namespace }}
`;

/** make.hpp: the objects that only hand code can make. Written once. */
export const MAKE_TEMPLATE = `{% for l in comments %}
{{ l }}
{% endfor %}
#pragma once

// Without this line the test uses what you wrote below. With it, it says NOT RUN and tests nothing. Remove it when you are done.
#define {{ notWritten }}

#include "{{ header }}"

namespace {{ namespace }} {

{% for l in lines %}
{{ l }}
{% endfor %}

}  // namespace {{ namespace }}
`;
