/* ANA-SPL messages. Generated from baseline 2.4-r118-e6381e96c474, revision r118, checksum e6381e96c4747ab5e872cc227e33a4bfae778a05489f1dd6adda411ff510722a. Do not edit.
 * Decoded contents, not a wire image: unpack field by field. */
#ifndef ICD_ANA_SPL_H
#define ICD_ANA_SPL_H

#include <stdbool.h>
#include <stdint.h>

/* ICD-PHY-0308, analog channels */
typedef struct {
    double left_surface_sensor_ain; /* deg, V on the wire, DCU */
} ANA_SPL_SurfaceSense_Left_t;

/* ICD-PHY-0308-A1, A/D input of DCU */
#define ANA_SPL_LEFT_SURFACE_SENSOR_AIN_BITS 12
#define ANA_SPL_LEFT_SURFACE_SENSOR_AIN_CODE_MIN 0
#define ANA_SPL_LEFT_SURFACE_SENSOR_AIN_CODE_MAX 4095
#define ANA_SPL_LEFT_SURFACE_SENSOR_AIN_SCALE (0.018310546875) /* deg per count */
#define ANA_SPL_LEFT_SURFACE_SENSOR_AIN_OFFSET (-37.5) /* deg */
#define ANA_SPL_LEFT_SURFACE_SENSOR_AIN_INVALID_BELOW 205
#define ANA_SPL_LEFT_SURFACE_SENSOR_AIN_INVALID_ABOVE 3891

static inline double ANA_SPL_left_surface_sensor_ain_to_eng(uint16_t raw)
{
    return ANA_SPL_LEFT_SURFACE_SENSOR_AIN_SCALE * (double)raw + ANA_SPL_LEFT_SURFACE_SENSOR_AIN_OFFSET;
}

static inline bool ANA_SPL_left_surface_sensor_ain_in_range(uint16_t raw)
{
    return raw >= 205 && raw <= 3891;
}

#endif
