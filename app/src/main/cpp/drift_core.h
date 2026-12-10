// Glue between the Drift sound engine (drift.cpp) and an audio callback. No Android code in here, so it can be tested on any computer.
#pragma once

namespace drift {

// Sets the engine up for this sample rate and empties the event queue and the clock.
// Only call while no audio thread is rendering (before the stream starts, or after it is closed).
void create(int sampleRate, float rtS, float rtL, float dampS, float dampL, float gainS, float gainL);

// Queue events from the page. `csv` holds numbers separated by commas, twelve per event:
// time (seconds), type, then ten parameters. Safe to call from any one thread at a time. Returns how many events were queued.
int push(const char* csv);

// Audio thread only: apply the queued events, then render `frames` frames of interleaved stereo floats.
void render(float* out, int frames);

// Seconds of audio rendered so far. The page schedules everything against this clock.
double now();

// Average time spent rendering one callback, and the length of a callback, both in milliseconds, since the last call.
// Returns false if nothing has been rendered since then.
bool takeStats(double* avgRenderMs, double* callbackMs);

// How many events were thrown away because the queue was full (should stay 0).
unsigned dropped();

}  // namespace drift
