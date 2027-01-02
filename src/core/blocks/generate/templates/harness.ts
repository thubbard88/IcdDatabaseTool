/** The files of the test harness of a block (#437). The lines that depend on the block are made in ../harness.ts. */

/** icd_blocks_test/harness.hpp: what all harnesses share. It compares values, runs the cases and writes the report. */
export const SUPPORT_TEMPLATE = `{{ banner }}
#pragma once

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

/** The value of one in port in one step. Tag is the port, so that the values of two ports cannot change places. */
template <class T, class Tag>
struct Value {
  explicit Value(const T& v) : value(v) {}
  T value;
};

/** An array: every element has to be written, or all(). */
template <class T, std::size_t N, class Tag>
struct Value<std::array<T, N>, Tag> {
  template <std::size_t M>
  explicit Value(const T (&v)[M]) {
    static_assert(M == N, "write every element of the array, or use all()");
    for (std::size_t i = 0; i < M && i < N; ++i) value[i] = v[i];
  }
  static Value all(const T& v) {
    Value out;
    out.value.fill(v);
    return out;
  }
  std::array<T, N> value{};

 private:
  Value() = default;
};

/** What is expected of one out port that is compared exactly: {value}, or {unchecked}. */
template <class T, class Tag>
struct Exact {
  explicit Exact(const T& v) : value(v) {}
  explicit Exact(Unchecked) : checked(false) {}
  T value{};
  bool checked = true;
  Tolerance tolerance{0.0, false};
};

/** With floats or doubles in it: {value}, {value, tolerance}, {value, tolerance, nanEqual}, or {unchecked}. */
template <class T, class Tag>
struct Near {
  explicit Near(const T& v, double by = 0.0) : value(v), tolerance{by, false} {}
  Near(const T& v, double by, NanEqual) : value(v), tolerance{by, true} {}
  explicit Near(Unchecked) : checked(false) {}
  T value{};
  bool checked = true;
  Tolerance tolerance{0.0, false};
};

template <class T, std::size_t N, class Tag>
struct Exact<std::array<T, N>, Tag> {
  template <std::size_t M>
  explicit Exact(const T (&v)[M]) {
    static_assert(M == N, "write every element of the array, or use all()");
    for (std::size_t i = 0; i < M && i < N; ++i) value[i] = v[i];
  }
  explicit Exact(Unchecked) : checked(false) {}
  static Exact all(const T& v) {
    Exact out{unchecked};
    out.checked = true;
    out.value.fill(v);
    return out;
  }
  std::array<T, N> value{};
  bool checked = true;
  Tolerance tolerance{0.0, false};
};

template <class T, std::size_t N, class Tag>
struct Near<std::array<T, N>, Tag> {
  template <std::size_t M>
  explicit Near(const T (&v)[M], double by = 0.0) : tolerance{by, false} { take(v); }
  template <std::size_t M>
  Near(const T (&v)[M], double by, NanEqual) : tolerance{by, true} { take(v); }
  explicit Near(Unchecked) : checked(false) {}
  static Near all(const T& v, double by = 0.0) {
    Near out{unchecked};
    out.checked = true;
    out.value.fill(v);
    out.tolerance.by = by;
    return out;
  }
  std::array<T, N> value{};
  bool checked = true;
  Tolerance tolerance{0.0, false};

 private:
  template <std::size_t M>
  void take(const T (&v)[M]) {
    static_assert(M == N, "write every element of the array, or use all()");
    for (std::size_t i = 0; i < M && i < N; ++i) value[i] = v[i];
  }
};

template <class Port, class T>
void check(Findings& found, const char* where, const T& got, const Port& want) {
  if (want.checked) same(found, where, got, want.value, want.tolerance);
}

/** The cases of one requirement. */
template <class Case>
struct Requirement {
  const char* id;
  const char* title;
  std::vector<Case> cases;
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

/**
 * Runs all cases, prints what came out, and writes the JUnit file to --junit <file> or XML_OUTPUT_FILE. Exit code: 1 when a
 * case failed, 2 when the report cannot be written or the arguments are wrong. A case that was not run changes no exit code.
 */
template <class Case, class Run>
int run(const char* block, const std::vector<Requirement<Case>>& all, Run runCase, const char* notCompared, int argc, char** argv) {
  std::string to;
  if (const char* env = std::getenv("XML_OUTPUT_FILE")) to = env;
  for (int i = 1; i < argc; ++i) {
    if (std::strcmp(argv[i], "--junit") != 0 || i + 1 >= argc) {
      std::cerr << "The only option is --junit <file>.\\n";
      return 2;
    }
    to = argv[++i];
  }
  // A report of an earlier run must not stay when this one ends in the middle.
  if (!to.empty()) std::remove(to.c_str());

  std::vector<Done> done;
  std::string untested;
  for (const Requirement<Case>& r : all) {
    bool tested = false;
    for (const Case& c : r.cases) {
      Done d{r.id, c.name, State::notRun, ""};
      if (c.steps.empty()) {
        d.why = "Not run: the case has no step.";
      } else {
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
      done.push_back(d);
    }
    if (r.cases.empty()) done.push_back(Done{r.id, r.title[0] ? r.title : r.id, State::notRun, "Not run: this requirement has no case."});
    if (!tested) untested += (untested.empty() ? "" : ", ") + std::string(r.id);
  }
  if (all.empty()) done.push_back(Done{"", "no case", State::notRun, "Not run: this block owns no low-level requirement, so it has no case."});

  std::size_t passed = 0;
  std::size_t failed = 0;
  for (const Done& d : done) {
    const char* word = d.state == State::passed ? "passed " : d.state == State::failed ? "FAILED " : "NOT RUN";
    std::cout << word << "  " << (d.requirement.empty() ? "" : d.requirement + ": ") << d.name << '\\n';
    if (!d.why.empty()) std::cout << "         " << d.why << '\\n';
    if (d.state == State::passed) ++passed;
    if (d.state == State::failed) ++failed;
  }
  std::cout << block << ": " << passed << " passed, " << failed << " failed, " << done.size() - passed - failed << " not run.\\n";
  if (!untested.empty()) std::cout << "Requirements that no case tested: " << untested << ".\\n";
  if (notCompared[0]) std::cout << "Not compared: " << notCompared << ".\\n";

  if (!to.empty()) {
    std::ofstream file(to, std::ios::binary);
    file << report(block, done, notCompared);
    file.close();
    if (!file) {
      std::cerr << "The report cannot be written to " << to << ".\\n";
      return 2;
    }
  }
  return failed ? 1 : 0;
}

}  // namespace icd_test
`;

/** <block>_test.hpp: what a case is made of. The files of cases include it. */
export const TYPES_HEADER_TEMPLATE = `{{ banner }}
#pragma once

#include "icd_blocks_test/harness.hpp"
#include "{{ header }}"
{% for c in compares %}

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
      {"{{ r.id }}", "{{ r.title }}", {{ r.cases }}()},
{% endfor %}
  };
  return ::icd_test::run("{{ block }}", all, runCase, "{{ notCompared }}", argc, argv);
}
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

#include "{{ header }}"

namespace {{ namespace }} {

{% for l in lines %}
{{ l }}
{% endfor %}

}  // namespace {{ namespace }}
`;
