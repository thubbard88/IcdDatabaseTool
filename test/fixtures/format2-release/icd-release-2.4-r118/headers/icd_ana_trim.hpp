// ANA-TRIM messages. Generated from baseline 2.4-r118-e6381e96c474, revision r118, checksum e6381e96c4747ab5e872cc227e33a4bfae778a05489f1dd6adda411ff510722a. Do not edit.
// Decoded contents, not a wire image: unpack field by field.
#pragma once

#include <cstdint>

namespace icd {
namespace ana_trim {

// ICD-PHY-0309, analog channels
struct PitchTrim_Cmd {
    double pitch_trim_rate_cmd_aout{}; // deg/s, V on the wire, FCC-A
};

// ICD-PHY-0309-A1, D/A output of FCC-A
namespace pitch_trim_rate_cmd_aout {
inline constexpr int kBits = 12;
inline constexpr std::int16_t kCodeMin = (-2048);
inline constexpr std::int16_t kCodeMax = 2047;
inline constexpr double kScale = 0.001220703125; // deg/s per count
inline constexpr double kOffset = 0.0; // deg/s

// Nearest code, ties away from zero, held to the output limits. Not a number gives the lowest code.
constexpr std::int16_t fromEng(double value)
{
    const double code = (value - kOffset) / kScale;
    if (!(code > static_cast<double>((-1638)))) { return (-1638); }
    if (code >= static_cast<double>(1638)) { return 1638; }
    return static_cast<std::int16_t>(code < 0.0 ? code - 0.5 : code + 0.5);
}
} // namespace pitch_trim_rate_cmd_aout

} // namespace ana_trim
} // namespace icd
