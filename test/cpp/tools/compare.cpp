// For Bazel: runs a program and compares what it prints with a file. scripts/cppCheck.mjs does the same by itself.
#include <cstdio>
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>

namespace {

std::string withoutReturns(const std::string& text) {
  std::string result;
  for (const char c : text) {
    if (c != '\r') result += c;
  }
  return result;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 3) {
    std::cerr << "Use: compare <program> <file with the expected output>\n";
    return 2;
  }
  std::ifstream file(argv[2], std::ios::binary);
  if (!file) {
    std::cerr << "Cannot read " << argv[2] << '\n';
    return 2;
  }
  const std::string expected((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());

  if (expected.find_first_not_of(" \t\r\n") == std::string::npos) {
    std::cerr << argv[2] << " is empty: a program that does nothing would pass.\n";
    return 2;
  }

  const std::string command = '"' + std::string(argv[1]) + '"';
  std::FILE* pipe = popen(command.c_str(), "r");
  if (pipe == nullptr) {
    std::cerr << "Cannot start " << argv[1] << '\n';
    return 2;
  }
  std::string printed;
  for (int c = std::fgetc(pipe); c != EOF; c = std::fgetc(pipe)) printed += static_cast<char>(c);
  if (pclose(pipe) != 0) {
    std::cerr << "The program failed.\n" << printed;
    return 1;
  }
  if (withoutReturns(printed) != withoutReturns(expected)) {
    std::cerr << "Expected:\n" << expected << "Printed:\n" << printed;
    return 1;
  }
  return 0;
}
