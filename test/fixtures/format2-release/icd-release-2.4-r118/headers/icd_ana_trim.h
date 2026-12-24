/* ANA-TRIM messages. Generated from baseline 2.4-r118-e6381e96c474, revision r118, checksum e6381e96c4747ab5e872cc227e33a4bfae778a05489f1dd6adda411ff510722a. Do not edit.
 * Decoded contents, not a wire image: unpack field by field. */
#ifndef ICD_ANA_TRIM_H
#define ICD_ANA_TRIM_H

#include <stdbool.h>
#include <stdint.h>

/* ICD-PHY-0309, analog channels */
typedef struct {
    double pitch_trim_rate_cmd_aout; /* deg/s, V on the wire, FCC-A */
} ANA_TRIM_PitchTrim_Cmd_t;

/* ICD-PHY-0309-A1, D/A output of FCC-A */
#define ANA_TRIM_PITCH_TRIM_RATE_CMD_AOUT_BITS 12
#define ANA_TRIM_PITCH_TRIM_RATE_CMD_AOUT_CODE_MIN (-2048)
#define ANA_TRIM_PITCH_TRIM_RATE_CMD_AOUT_CODE_MAX 2047
#define ANA_TRIM_PITCH_TRIM_RATE_CMD_AOUT_SCALE (0.001220703125) /* deg/s per count */
#define ANA_TRIM_PITCH_TRIM_RATE_CMD_AOUT_OFFSET (0.0) /* deg/s */

/* Nearest code, ties away from zero, held to the output limits. Not a number gives the lowest code. */
static inline int16_t ANA_TRIM_pitch_trim_rate_cmd_aout_from_eng(double value)
{
    const double code = (value - ANA_TRIM_PITCH_TRIM_RATE_CMD_AOUT_OFFSET) / ANA_TRIM_PITCH_TRIM_RATE_CMD_AOUT_SCALE;
    if (!(code > (double)(-1638))) { return (-1638); }
    if (code >= (double)1638) { return 1638; }
    return (int16_t)(code < 0.0 ? code - 0.5 : code + 0.5);
}

#endif
