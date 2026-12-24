// ANA-SPL messages. Generated from baseline 2.4-r118-e6381e96c474, revision r118, checksum e6381e96c4747ab5e872cc227e33a4bfae778a05489f1dd6adda411ff510722a. Do not edit.
// Decoded contents, not a wire image: unpack field by field.
#pragma once

#include <cstdint>

namespace icd {
namespace ana_spl {

// ICD-PHY-0308, analog channels
struct SurfaceSense_Left {
    double left_surface_sensor_ain{}; // deg, V on the wire, DCU
};

// ICD-PHY-0308-A1, A/D input of DCU
namespace left_surface_sensor_ain {
inline constexpr int kBits = 12;
inline constexpr std::uint16_t kCodeMin = 0;
inline constexpr std::uint16_t kCodeMax = 4095;
inline constexpr double kScale = 0.018310546875; // deg per count
inline constexpr double kOffset = -37.5; // deg
inline constexpr std::uint16_t kInvalidBelow = 205;
inline constexpr std::uint16_t kInvalidAbove = 3891;

constexpr double toEng(std::uint16_t raw) { return kScale * static_cast<double>(raw) + kOffset; }

constexpr bool inRange([[maybe_unused]] std::uint16_t raw)
{
    return raw >= 205 && raw <= 3891;
}
} // namespace left_surface_sensor_ain

} // namespace ana_spl
} // namespace icd
