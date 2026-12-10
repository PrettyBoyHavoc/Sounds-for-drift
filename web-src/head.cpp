// Drift sound engine in C++ (freestanding WebAssembly, no libc).
// The JavaScript "conductor" decides what to play and when; this file turns those events into audio.
// Everything here is plain portable C++: the same file can be built into an Android app later.
typedef float f32;
typedef unsigned int u32;
typedef double f64;

#if defined(__wasm__)
// WebAssembly build: no libc, so the few C runtime pieces the compiler may call are written out here.
#pragma clang optimize off
extern "C" {
void* memset(void* d, int c, unsigned long n) { unsigned char* p = (unsigned char*)d; while (n--) *p++ = (unsigned char)c; return d; }
void* memcpy(void* d, const void* s, unsigned long n) { unsigned char* p = (unsigned char*)d; const unsigned char* q = (const unsigned char*)s; while (n--) *p++ = *q++; return d; }
void* memmove(void* d, const void* s, unsigned long n) {
  unsigned char* p = (unsigned char*)d; const unsigned char* q = (const unsigned char*)s;
  if (p < q) { while (n--) *p++ = *q++; } else { p += n; q += n; while (n--) *--p = *--q; }
  return d;
}
}
#pragma clang optimize on

// ...and the five maths functions come from the host (JavaScript's Math).
extern "C" {
__attribute__((import_module("m"), import_name("sin"))) f64 js_sin(f64);
__attribute__((import_module("m"), import_name("cos"))) f64 js_cos(f64);
__attribute__((import_module("m"), import_name("pow"))) f64 js_pow(f64, f64);
__attribute__((import_module("m"), import_name("exp"))) f64 js_exp(f64);
__attribute__((import_module("m"), import_name("log"))) f64 js_log(f64);
}
#else
// Native build (Android): the normal C library supplies memset/memcpy and the maths functions.
extern "C" { double sin(double); double cos(double); double pow(double, double); double exp(double); double log(double); }
static inline f64 js_sin(f64 x) { return sin(x); }
static inline f64 js_cos(f64 x) { return cos(x); }
static inline f64 js_pow(f64 a, f64 b) { return pow(a, b); }
static inline f64 js_exp(f64 x) { return exp(x); }
static inline f64 js_log(f64 x) { return log(x); }
#endif

static const f32 PI = 3.14159265358979f;
static const f32 TWO_PI = 6.28318530717959f;
static f32 SR = 48000.f;
static const int MAXB = 128;

// ------------------------------------------------------------------ small helpers
static inline f32 fabs_(f32 x) { return x < 0 ? -x : x; }
static inline f32 fmin_(f32 a, f32 b) { return a < b ? a : b; }
static inline f32 fmax_(f32 a, f32 b) { return a > b ? a : b; }
static inline f32 sqrt_(f32 x) { return __builtin_sqrtf(x); }

// 2^x for moderate x, polynomial on the fraction
static inline f32 fexp2(f32 x) {
  if (x < -120.f) return 0.f;
  if (x > 120.f) x = 120.f;
  f32 fl = (f32)(int)x; if (fl > x) fl -= 1.f;
  f32 f = x - fl;
  f32 p = 1.f + f * (0.6931472f + f * (0.2402265f + f * (0.0555041f + f * (0.0096181f + f * 0.0013333f))));
  int e = (int)fl + 127;
  union { u32 i; f32 f; } u; u.i = (u32)e << 23;
  return p * u.f;
}
static inline f32 fexp(f32 x) { return fexp2(x * 1.4426950f); }

static f32 sinTab[2050];
static inline f32 fsin01(f32 ph) {            // phase in turns, any value >= 0
  ph -= (f32)(int)ph;
  f32 x = ph * 2048.f; int i = (int)x; f32 fr = x - (f32)i;
  return sinTab[i] + (sinTab[i + 1] - sinTab[i]) * fr;
}

static u32 mulberryState = 0;
static f32 mulberryNext() {
  mulberryState += 0x6D2B79F5u;
  u32 t = (mulberryState ^ (mulberryState >> 15)) * (1u | mulberryState);
  t = (t + ((t ^ (t >> 7)) * (61u | t))) ^ t;
  return (f32)((t ^ (t >> 14)) >> 8) / 16777216.f;
}

static void panGains(f32 pan, f32* gl, f32* gr) {
  if (pan < -1.f) pan = -1.f; if (pan > 1.f) pan = 1.f;
  f32 x = (pan + 1.f) * 0.5f;
  *gl = (f32)js_cos(x * PI * 0.5f); *gr = (f32)js_sin(x * PI * 0.5f);
}
static inline f32 cents(f32 c) { return fexp2(c / 1200.f); }

// ------------------------------------------------------------------ smoothed parameter (like setTargetAtTime)
struct Par {
  f32 v, t, tc;
  void set(f32 val, f32 tcs) { t = val; if (tcs <= 0.002f) { v = val; tc = 0.f; } else tc = tcs; }
  // advance by m samples; returns the previous value
  f32 step(int m) {
    f32 old = v;
    if (tc > 0.f) {
      v = t + (v - t) * fexp(-(f32)m / (tc * SR));
      if (fabs_(v - t) < 1e-7f * (1.f + fabs_(t))) { v = t; tc = 0.f; }
    }
    return old;
  }
};

// ------------------------------------------------------------------ biquad (WebAudio formulas)
enum { LP, HP, BP, LS, HS };
struct Bq {
  f32 b0, b1, b2, a1, a2;
  f32 z1[2], z2[2];
  int type; f32 lastF, lastQ;
  void init(int ty) { type = ty; z1[0] = z1[1] = z2[0] = z2[1] = 0; lastF = -1; lastQ = -1; b0 = 1; b1 = b2 = a1 = a2 = 0; }
  // q: dB resonance for lp/hp, plain Q for bp; gain: dB for shelves
  void set(f32 f, f32 q, f32 gainDb) {
    f32 key = f + gainDb * 1000.f;
    if (key == lastF && q == lastQ) return;
    lastF = key; lastQ = q;
    if (f > SR * 0.49f) f = SR * 0.49f; if (f < 5.f) f = 5.f;
    f32 w0 = TWO_PI * f / SR, c = (f32)js_cos(w0), s = (f32)js_sin(w0);
    f32 B0, B1, B2, A0, A1, A2;
    if (type == LP) {
      f32 al = s / (2.f * (f32)js_pow(10.0, q / 20.0));
      B0 = (1 - c) * 0.5f; B1 = 1 - c; B2 = B0; A0 = 1 + al; A1 = -2 * c; A2 = 1 - al;
    } else if (type == HP) {
      f32 al = s / (2.f * (f32)js_pow(10.0, q / 20.0));
      B0 = (1 + c) * 0.5f; B1 = -(1 + c); B2 = B0; A0 = 1 + al; A1 = -2 * c; A2 = 1 - al;
    } else if (type == BP) {
      f32 al = s / (2.f * q);
      B0 = al; B1 = 0; B2 = -al; A0 = 1 + al; A1 = -2 * c; A2 = 1 - al;
    } else {
      f32 A = (f32)js_pow(10.0, gainDb / 40.0), al = s * 0.5f * 1.41421356f, sa = 2.f * sqrt_(A) * al;
      if (type == LS) {
        B0 = A * ((A + 1) - (A - 1) * c + sa); B1 = 2 * A * ((A - 1) - (A + 1) * c); B2 = A * ((A + 1) - (A - 1) * c - sa);
        A0 = (A + 1) + (A - 1) * c + sa; A1 = -2 * ((A - 1) + (A + 1) * c); A2 = (A + 1) + (A - 1) * c - sa;
      } else {
        B0 = A * ((A + 1) + (A - 1) * c + sa); B1 = -2 * A * ((A - 1) + (A + 1) * c); B2 = A * ((A + 1) + (A - 1) * c - sa);
        A0 = (A + 1) - (A - 1) * c + sa; A1 = 2 * ((A - 1) - (A + 1) * c); A2 = (A + 1) - (A - 1) * c - sa;
      }
    }
    f32 inv = 1.f / A0; b0 = B0 * inv; b1 = B1 * inv; b2 = B2 * inv; a1 = A1 * inv; a2 = A2 * inv;
  }
  inline f32 run(int ch, f32 x) {
    f32 y = b0 * x + z1[ch];
    z1[ch] = b1 * x - a1 * y + z2[ch];
    z2[ch] = b2 * x - a2 * y;
    return y;
  }
};

// ------------------------------------------------------------------ noise (soft pink-ish, same recipe as the original)
static f32* noiseBuf; static int noiseLen;
static f32 noiseAt(f64 pos) {           // linear interpolation, wraps
  f64 p = pos - (f64)(long)(pos / noiseLen) * noiseLen; if (p < 0) p += noiseLen;
  int i = (int)p; f32 fr = (f32)(p - i); int j = i + 1; if (j >= noiseLen) j = 0;
  return noiseBuf[i] + (noiseBuf[j] - noiseBuf[i]) * fr;
}

// ------------------------------------------------------------------ band-limited-ish oscillators
static inline f32 polyBlep(f32 t, f32 dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1.f; }
  if (t > 1.f - dt) { t = (t - 1.f) / dt; return t * t + t + t + 1.f; }
  return 0.f;
}
static inline f32 sawOsc(f32 ph, f32 dt) { return 2.f * ph - 1.f - polyBlep(ph, dt); }
static inline f32 triOsc(f32 ph) { return 4.f * fabs_(ph - 0.5f) - 1.f; }       // starts at +1; phase offset handled by caller
static inline f32 advance(f32 ph, f32 inc) { ph += inc; if (ph >= 1.f) ph -= 1.f; return ph; }

// ------------------------------------------------------------------ buses
static f32 padL[MAXB], padR[MAXB], droneL[MAXB], droneR[MAXB], texL[MAXB], texR[MAXB];
static f32 moteL[MAXB], moteR[MAXB], accL[MAXB], accR[MAXB], sendL[MAXB], sendR[MAXB];
static f32 busL[MAXB], busR[MAXB], revL[MAXB], revR[MAXB], dlyL[MAXB], dlyR[MAXB];
static f32 outBufL[MAXB], outBufR[MAXB];

// ------------------------------------------------------------------ parameters
enum {
  P_MASTER, P_EQHI, P_EQLO, P_WETS, P_WETL, P_DLYWET, P_MOTEBUS, P_ACCBUS, P_PADBUS, P_DRONEBUS, P_TEXBUS,
  P_DRONELP, P_GSUB, P_GSINE, P_GSAW, P_DSINE, P_DSAW, P_DFIFTH, P_DSUB,
  P_PADLP, /* 5 */ P_PADSG = P_PADLP + 5, /* 5 */ P_SUBF = P_PADSG + 5, /* 10 */ P_SUBXF = P_SUBF + 10, /* 10 */ P_SUBSX = P_SUBXF + 10, /* 10 */
  P_WG = P_SUBSX + 10, /* 2 */ P_WBP = P_WG + 2, /* 2 */ P_COUNT = P_WBP + 2
};
static Par par[P_COUNT];

// ------------------------------------------------------------------ master chain
static Bq mHp, mEqLo, mEqHi, mLp;
static f32 compEnvDb = 0.f, compMakeup = 1.f;
static f32 compThr = -20.f, compKnee = 18.f, compRatio = 3.5f;
static f32 cLinThr, cK, cKneeThr, cKneeThrDb, cYKneeDb, cSlope;
static f32 cdb2lin(f32 d) { return (f32)js_pow(10.0, d / 20.0); }
static f32 clin2db(f32 x) { return 20.f * (f32)js_log((f64)x) * 0.43429448f; }
static f32 kneeCurve(f32 x, f32 k) { if (x < cLinThr) return x; return cLinThr + (1.f - (f32)js_exp(-(f64)k * (x - cLinThr))) / k; }
static f32 slopeAt(f32 x, f32 k) {
  if (x < cLinThr) return 1.f;
  f32 x2 = x * 1.001f, xDb = clin2db(x), x2Db = clin2db(x2), y = kneeCurve(x, k), y2 = kneeCurve(x2, k);
  return (clin2db(y2) - clin2db(y)) / (x2Db - xDb);
}
static f32 saturateC(f32 x) {
  if (x < cKneeThr) return kneeCurve(x, cK);
  f32 xDb = clin2db(x), yDb = cYKneeDb + cSlope * (xDb - cKneeThrDb);
  return cdb2lin(yDb);
}
static void compSetup() {
  cLinThr = cdb2lin(compThr); cSlope = 1.f / compRatio;
  f32 minK = 0.1f, maxK = 10000.f, k = 5.f, x = cdb2lin(compThr + compKnee);
  for (int i = 0; i < 15; i++) { f32 s = slopeAt(x, k); if (s < cSlope) maxK = k; else minK = k; k = sqrt_(minK * maxK); }
  cK = k; cKneeThrDb = compThr + compKnee; cKneeThr = cdb2lin(cKneeThrDb);
  cYKneeDb = clin2db(kneeCurve(cKneeThr, cK));
  f32 full = saturateC(1.f); compMakeup = (f32)js_pow(1.0 / (f64)full, 0.6);
}
static f32 compGainDb(f32 x) {       // gain change in dB for a detected linear level
  if (x < 1e-6f) return 0.f;
  f32 g = saturateC(x) / x; if (g > 1.f) g = 1.f; return clin2db(g);
}

// ------------------------------------------------------------------ reverb: two feedback delay networks (short room, long hall)
static const int NL = 8;
struct Fdn {
  f32* buf[NL]; int len[NL]; int pos[NL]; f32 g[NL]; f32 lpS[NL]; f32 damp;
  f32 apBuf[4][2400]; int apLen[4]; int apPos[4];
  f32 inGain; f32 outGain;
  void init(f32 rt60, f32 sizeMul, f32 dampCoef, f32 in, f32 out, f32* mem, int memPerLine) {
    static const f32 ms[NL] = { 31.7f, 37.9f, 43.1f, 47.3f, 53.9f, 59.3f, 67.1f, 73.7f };
    for (int i = 0; i < NL; i++) {
      len[i] = (int)(ms[i] * 0.001f * SR * sizeMul); if (len[i] >= memPerLine) len[i] = memPerLine - 1;
      buf[i] = mem + i * memPerLine; for (int k = 0; k < memPerLine; k++) buf[i][k] = 0; pos[i] = 0; lpS[i] = 0;
      g[i] = (f32)js_pow(10.0, -3.0 * (f32)len[i] / SR / rt60);
    }
    damp = dampCoef; inGain = in; outGain = out;
    static const f32 aps[4] = { 5.1f, 7.7f, 11.3f, 3.3f };
    for (int i = 0; i < 4; i++) { apLen[i] = (int)(aps[i] * 0.001f * SR); if (apLen[i] > 2399) apLen[i] = 2399; apPos[i] = 0; for (int k = 0; k < 2400; k++) apBuf[i][k] = 0; }
  }
  inline f32 ap(int i, f32 x) {
    f32 d = apBuf[i][apPos[i]], y = -0.6f * x + d;
    apBuf[i][apPos[i]] = x + 0.6f * y; if (++apPos[i] >= apLen[i]) apPos[i] = 0; return y;
  }
  // stereo in, adds to stereo out
  void process(const f32* inL, const f32* inR, f32* oL, f32* oR, int m) {
    for (int n = 0; n < m; n++) {
      f32 x = (inL[n] + inR[n]) * 0.5f * inGain;
      x = ap(0, x); x = ap(1, x);
      f32 xs = (inL[n] - inR[n]) * 0.5f * inGain;
      xs = ap(2, xs); xs = ap(3, xs);
      f32 d[NL], s = 0;
      for (int i = 0; i < NL; i++) { d[i] = buf[i][pos[i]]; s += d[i]; }
      // Hadamard-like mixing via sum trick: y_i = d_i - (2/N) * sum  (Householder), keeps energy
      f32 k = s * (2.f / NL);
      f32 l = 0, r = 0;
      for (int i = 0; i < NL; i++) {
        f32 y = (d[i] - k) * g[i];
        lpS[i] += damp * (y - lpS[i]); y = lpS[i];
        f32 in = x + ((i & 1) ? -xs : xs);
        buf[i][pos[i]] = y + in * 0.5f;
        if (++pos[i] >= len[i]) pos[i] = 0;
        if (i & 1) r += d[i]; else l += d[i];
      }
      oL[n] += l * outGain; oR[n] += r * outGain;
    }
  }
};
static Fdn fdnS, fdnL;
static f32* fdnMemS; static f32* fdnMemL; static int fdnMemPer;

// ------------------------------------------------------------------ ping-pong echo
static f32* dlyBufL[2]; static f32* dlyBufR[2];   // [channel]
static int dlyLenL, dlyLenR, dlyPosL, dlyPosR;
static Bq dlyFb;

// ------------------------------------------------------------------ pad / drone / wind state
struct SubV { f32 pa, pb, ps; };
static SubV sub[5][2];
static Bq padLp[5];
static f32 slowPh = 0, lfoV[5], lfoS[5], droneDetPh = 0, windLfo[2];
static f32 phDSine, phDSaw, phDFifth, phDSub;
static Bq droneLp;
static f32 windPos[2]; static Bq windBp[2];
static f64 clockFrames = 0;   // frames rendered so far
static f32 padPanLv[5][2], padPanSv[5][2];
static f32 windPan[2][2];

