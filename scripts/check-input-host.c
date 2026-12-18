/* Host test only. All input transitions are synthetic. Link with the pinned
 * engineering archive's portable input state machine and report encoder. */
#include "su7_feature.h"
#include <stdio.h>

static su7_inputs inputs;
static uint32_t ticks = UINT32_MAX - 23u;
static uint32_t sequence = UINT32_MAX - 7u;

static int sample(uint32_t elapsed, uint16_t mask, uint8_t phase) {
    su7_event events[SU7_MAX_EVENTS];
    ticks += elapsed;
    const size_t n = su7_inputs_sample(&inputs, ticks, mask, phase, events);
    for (size_t i = 0; i < n; ++i) {
        uint8_t report[SU7_FEATURE_SIZE];
        su7_event_report(&events[i], sequence++, report);
        if (fwrite(report, 1, sizeof report, stdout) != sizeof report) return 1;
    }
    return 0;
}

int main(void) {
    if (!su7_inputs_init(&inputs, 0, 0, 5, 4)) return 2;
    for (uint16_t mask = 0; mask < (1u << SU7_CONTACT_COUNT); ++mask) {
        /* A short contact bounce, reversed motion and a skipped phase
         * must not create extra steps or complete a press. */
        if (sample(1, mask, 1) || sample(1, 0, 0) ||
            sample(1, 0, 3) || sample(1, 0, 0)) return 3;
        /* Complete one positive step in the same sample as the presses.
         * A stable hold should not repeat. Lift while turning back. */
        if (sample(1, mask, 0) || sample(1, mask, 1) ||
            sample(1, mask, 3) || sample(2, mask, 2) ||
            sample(1, mask, 0) || sample(100, mask, 0)) return 4;
        if (sample(1, 0, 0) || sample(1, 0, 2) || sample(1, 0, 3) ||
            sample(2, 0, 1) || sample(1, 0, 0)) return 5;
    }
    return fflush(stdout) != 0;
}
