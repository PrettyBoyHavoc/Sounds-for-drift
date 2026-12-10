#include "drift_core.h"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <mutex>

// The whole engine is one translation unit with static state; it is included here so nothing else can touch that state.
#include "drift.cpp"

namespace drift {
namespace {

struct Msg { double t; int type; float a[10]; };

constexpr uint32_t kRing = 8192;              // events waiting for the audio thread (a power of two)
Msg g_ring[kRing];
std::atomic<uint32_t> g_wr{0}, g_rd{0};
std::mutex g_pushLock;                        // keeps two writers from interleaving; the audio thread never takes it
std::atomic<int64_t> g_frames{0};
std::atomic<uint32_t> g_dropped{0};
int g_sr = 48000;

std::atomic<int64_t> g_renderNs{0}, g_callbacks{0}, g_frameSum{0};

}  // namespace

void create(int sampleRate, float rtS, float rtL, float dampS, float dampL, float gainS, float gainL) {
  g_sr = sampleRate;
  g_rd.store(0); g_wr.store(0); g_frames.store(0); g_dropped.store(0);
  g_renderNs.store(0); g_callbacks.store(0); g_frameSum.store(0);
  ::init((f32)sampleRate, rtS, rtL, dampS, dampL, gainS, gainL);
}

int push(const char* csv) {
  if (!csv) return 0;
  std::lock_guard<std::mutex> lk(g_pushLock);
  double v[12]; int k = 0, queued = 0;
  const char* p = csv;
  while (*p) {
    char* end = nullptr;
    double x = std::strtod(p, &end);
    if (end == p) break;                      // not a number: stop rather than guess
    v[k++] = x; p = end;
    if (*p == ',') p++;
    if (k == 12) {
      k = 0;
      uint32_t w = g_wr.load(std::memory_order_relaxed);
      if (w - g_rd.load(std::memory_order_acquire) >= kRing) { g_dropped.fetch_add(1); continue; }
      Msg& m = g_ring[w & (kRing - 1)];
      m.t = v[0]; m.type = (int)v[1];
      for (int i = 0; i < 10; i++) m.a[i] = (float)v[2 + i];
      g_wr.store(w + 1, std::memory_order_release);
      queued++;
    }
  }
  return queued;
}

void render(float* out, int frames) {
  auto t0 = std::chrono::steady_clock::now();
  // 1. hand everything the page has queued to the engine (only this thread ever touches the engine)
  uint32_t r = g_rd.load(std::memory_order_relaxed), w = g_wr.load(std::memory_order_acquire);
  while (r != w) {
    const Msg& m = g_ring[r & (kRing - 1)];
    ::ev(m.t, m.type, m.a[0], m.a[1], m.a[2], m.a[3], m.a[4], m.a[5], m.a[6], m.a[7], m.a[8], m.a[9]);
    r++;
  }
  g_rd.store(r, std::memory_order_release);
  // 2. render in pieces the engine's output buffers can hold
  int64_t base = g_frames.load(std::memory_order_relaxed);
  int done = 0;
  while (done < frames) {
    int n = frames - done; if (n > 4096) n = 4096;
    ::render((f64)(base + done), n);
    const float* L = ::hostOutL(); const float* R = ::hostOutR();
    float* o = out + 2 * (size_t)done;
    for (int i = 0; i < n; i++) { o[2 * i] = L[i]; o[2 * i + 1] = R[i]; }
    done += n;
  }
  g_frames.store(base + frames, std::memory_order_release);
  auto t1 = std::chrono::steady_clock::now();
  g_renderNs.fetch_add(std::chrono::duration_cast<std::chrono::nanoseconds>(t1 - t0).count(), std::memory_order_relaxed);
  g_frameSum.fetch_add(frames, std::memory_order_relaxed);
  g_callbacks.fetch_add(1, std::memory_order_relaxed);
}

double now() { return (double)g_frames.load(std::memory_order_acquire) / (double)g_sr; }

bool takeStats(double* avgRenderMs, double* callbackMs) {
  int64_t ns = g_renderNs.exchange(0), cb = g_callbacks.exchange(0), fr = g_frameSum.exchange(0);
  if (cb <= 0) return false;
  *avgRenderMs = (double)ns / (double)cb / 1e6;
  *callbackMs = (double)fr / (double)cb / (double)g_sr * 1000.0;
  return true;
}

unsigned dropped() { return g_dropped.load(); }

}  // namespace drift
