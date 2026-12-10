// ------------------------------------------------------------------ one-shot voices
enum { V_NOTE, V_TONE, V_KNOCK, V_GUST, V_SWELL, V_FARBELL, V_CALL, V_GRIT };
struct Voice {
  bool on; int kind; int timbre; int wave;
  f32 f, f2, level, att, tc, peak, glideT, send, gl, gr, pan0, pan1, dur, ratio;
  f64 age, endAge;
  f32 ph1, ph2, ph3, phv;
  f32 env;
  f64 npos;
  Bq lp, bp;
};
static const int NV = 96;
static Voice voices[NV];

static Voice* allocVoice() {
  for (int i = 0; i < NV; i++) if (!voices[i].on) return &voices[i];
  int bi = 0; f64 ba = -1; for (int i = 0; i < NV; i++) if (voices[i].age > ba) { ba = voices[i].age; bi = i; }
  return &voices[bi];
}

// ------------------------------------------------------------------ event queue (sorted by time)
struct Ev { f64 frame; int type; f32 a[10]; };
static const int MAXEV = 4096;
static Ev evq[MAXEV]; static int evn = 0;
enum { E_SET = 0, E_NOTE, E_TONE, E_KNOCK, E_GUST, E_SWELL, E_FARBELL, E_CALL, E_GRIT, E_IMPULSE };

extern "C" {
void ev(f64 tSec, int type, f32 a, f32 b, f32 c, f32 d, f32 e, f32 f, f32 g, f32 h, f32 i, f32 j) {
  if (evn >= MAXEV) return;
  f64 fr = tSec * (f64)SR;
  int k = evn;
  while (k > 0 && evq[k - 1].frame > fr) { evq[k] = evq[k - 1]; k--; }
  evq[k].frame = fr; evq[k].type = type;
  evq[k].a[0] = a; evq[k].a[1] = b; evq[k].a[2] = c; evq[k].a[3] = d; evq[k].a[4] = e;
  evq[k].a[5] = f; evq[k].a[6] = g; evq[k].a[7] = h; evq[k].a[8] = i; evq[k].a[9] = j;
  evn++;
}
}

static f32 impulsePending = 0;
static int dbgFlags = 0;
static f32 hostL[4096]; static f32 hostR[4096];

static void startVoice(const Ev& e) {
  const f32* a = e.a;
  Voice* v = allocVoice();
  v->on = true; v->age = 0; v->endAge = 1e9; v->ph1 = v->ph2 = v->ph3 = v->phv = 0; v->env = 0;
  v->send = 0; v->pan0 = v->pan1 = 0; v->npos = 0; v->timbre = 0; v->wave = 0; v->ratio = 1; v->dur = 0;
  switch (e.type) {
    case E_NOTE:   // timbre, f, level, pan, noiseOffsetSec
      v->kind = V_NOTE; v->timbre = (int)a[0]; v->f = a[1]; v->level = a[2]; panGains(a[3], &v->gl, &v->gr); v->npos = a[4] * SR;
      switch (v->timbre) {
        case 0: v->att = 0.004f; v->tc = 1.3f; v->endAge = 8.0; break;
        case 1: v->att = 0.003f; v->tc = 0.5f; v->endAge = 8.0; v->lp.init(LP); break;
        case 2: v->att = 0.35f; v->tc = 1.5f; v->endAge = 8.0; break;
        case 3: v->att = 0.55f; v->tc = 0.6f; v->endAge = 5.0; v->lp.init(LP); v->bp.init(BP); v->bp.set(fmin_(v->f * 1.5f, 6000.f), 4.f, 0); break;
        default: v->att = 0.003f; v->tc = 0.12f; v->endAge = 3.0; break;
      }
      break;
    case E_TONE:   // wave, f, att, tc, peak, f2, glideT, pan, send
      v->kind = V_TONE; v->wave = (int)a[0]; v->f = a[1]; v->att = a[2]; v->tc = a[3]; v->peak = a[4]; v->f2 = a[5]; v->glideT = a[6];
      panGains(a[7], &v->gl, &v->gr); v->send = a[8]; v->endAge = v->att + v->tc * 7.f;
      break;
    case E_KNOCK:  // f, peak, type(0 band, 1 low), pan, send, noiseOffsetSec
      v->kind = V_KNOCK; v->f = a[0]; v->peak = a[1]; panGains(a[3], &v->gl, &v->gr); v->send = a[4]; v->npos = a[5] * SR; v->endAge = 0.12;
      v->lp.init(a[2] > 0.5f ? LP : BP); v->lp.set(v->f, a[2] > 0.5f ? 0.7f : 4.f, 0);
      break;
    case E_GUST:   // lvl, f0, f1, pan0, pan1, send, noiseOffsetSec
      v->kind = V_GUST; v->level = a[0]; v->f = a[1]; v->f2 = a[2]; v->pan0 = a[3]; v->pan1 = a[4]; v->send = a[5]; v->npos = a[6] * SR;
      v->endAge = 6.0; v->bp.init(BP); v->bp.set(v->f, 1.1f, 0);
      break;
    case E_SWELL:  // f, lvl, pan, send
      v->kind = V_SWELL; v->f = a[0]; v->level = a[1]; panGains(a[2], &v->gl, &v->gr); v->send = a[3]; v->endAge = 14.0; v->lp.init(LP); v->lp.set(520.f, 0.6f, 0);
      break;
    case E_FARBELL: // f, lvl, pan, send
      v->kind = V_FARBELL; v->f = a[0]; v->level = a[1]; panGains(a[2], &v->gl, &v->gr); v->send = a[3]; v->endAge = 12.0; v->lp.init(LP); v->lp.set(1500.f, 0.5f, 0);
      break;
    case E_CALL:   // f, lvl, durFactor, pan, send
      v->kind = V_CALL; v->f = a[0]; v->level = a[1]; v->dur = a[2]; panGains(a[3], &v->gl, &v->gr); v->send = a[4];
      v->endAge = 0.2 + a[2] * 3.5; v->lp.init(LP); v->lp.set(1800.f, 0.5f, 0);
      break;
    case E_GRIT:   // f, q, amp, dur, pan, noiseOffsetSec
      v->kind = V_GRIT; v->f = a[0]; v->peak = a[2]; v->dur = a[3]; panGains(a[4], &v->gl, &v->gr); v->npos = a[5] * SR; v->endAge = a[3];
      v->bp.init(BP); v->bp.set(v->f, a[1], 0);
      break;
    default: v->on = false; break;
  }
}

static void applyEvent(const Ev& e) {
  if (e.type == E_SET) { int id = (int)e.a[0]; if (id >= 0 && id < P_COUNT) par[id].set(e.a[1], e.a[2]); }
  else if (e.type == E_IMPULSE) impulsePending += e.a[0];
  else startVoice(e);
}

// ------------------------------------------------------------------ stereo panner on a stereo signal (WebAudio's rule)
static inline void pan2(f32 inL, f32 inR, f32 gl, f32 gr, bool left, f32* oL, f32* oR) {
  if (left) { *oL = inL + inR * gl; *oR = inR * gr; } else { *oL = inL * gl; *oR = inR + inL * gr; }
}

// ------------------------------------------------------------------ rendering
static f32 tmpA[MAXB], tmpB[MAXB], tmpC[MAXB];

static inline void addMono(f32* L, f32* R, f32 gl, f32 gr, f32 s, int n) { L[n] += s * gl; R[n] += s * gr; }

static void renderVoices(int m, f32 dt) {
  (void)dt;
  for (int vi = 0; vi < NV; vi++) {
    Voice* v = &voices[vi]; if (!v->on) continue;
    f32 inv = 1.f / SR;
    switch (v->kind) {
      case V_NOTE: {
        f32 f = v->f;
        f32 dk = fexp(-1.f / (v->tc * SR)), attN = v->att * SR;
        f32 mgv = 0, lpf = 3600.f, vibC = 0;
        f32 a0 = (f32)v->age;
        if (v->timbre == 0) mgv = f * 0.1f + f * 1.2f * fexp(-a0 / 0.45f);
        if (v->timbre == 1) { lpf = 750.f + 2850.f * fexp(-a0 / 0.18f); v->lp.set(lpf, 0.5f, 0); }
        if (v->timbre == 3) { f32 r = a0 / 1.1f; if (r > 1) r = 1; vibC = 8.f * r; v->lp.set(2800.f, 0.5f, 0); }
        f32 gtune = v->timbre == 3 ? 1.f : 1.f;
        (void)gtune;
        for (int n = 0; n < m; n++) {
          f32 age = (f32)(v->age + n * inv);
          f32 ev_;
          // envelope
          if (v->timbre == 3) {
            if (age < v->att) ev_ = 0.0001f + (v->level - 0.0001f) * age / v->att;
            else if (age < 1.5f) ev_ = v->level;
            else { f32 q = v->level * fexp(-(age - 1.5f) / v->tc); ev_ = q; }
          } else {
            if (age < v->att) ev_ = 0.0001f + (v->level - 0.0001f) * age / v->att;
            else ev_ = v->level * fexp(-(age - v->att) / v->tc);
          }
          f32 s = 0;
          switch (v->timbre) {
            case 0: {   // bell: FM sine
              f32 mod = fsin01(v->ph2);
              f32 fi = f + mgv * mod;
              v->ph1 = v->ph1 + fi * inv; v->ph1 -= (f32)(int)v->ph1; v->ph2 = advance(v->ph2, 3.5f * f * inv);
              s = fsin01(v->ph1); break;
            }
            case 1: {   // pluck: triangle + soft octave through a closing low-pass
              f32 x = 0.f; f32 p = v->ph1; x = p < 0.25f ? 4 * p : p < 0.75f ? 2 - 4 * p : 4 * p - 4;
              v->ph1 = advance(v->ph1, f * inv); v->ph2 = advance(v->ph2, 2.f * f * inv);
              x += 0.28f * fsin01(v->ph2);
              s = v->lp.run(0, x); break;
            }
            case 2: {   // glass: three near-harmonic sines
              v->ph1 = advance(v->ph1, f * inv); v->ph2 = advance(v->ph2, 2.003f * f * inv); v->ph3 = advance(v->ph3, 3.01f * f * inv);
              s = fsin01(v->ph1) + 0.3f * fsin01(v->ph2) + 0.1f * fsin01(v->ph3); break;
            }
            case 3: {   // breath: vibrato triangle + octave + soft noise, low-passed
              f32 vib = cents(vibC * fsin01(v->phv)); v->phv = advance(v->phv, 4.8f * inv);
              f32 p = v->ph1; f32 x = p < 0.25f ? 4 * p : p < 0.75f ? 2 - 4 * p : 4 * p - 4;
              v->ph1 = advance(v->ph1, f * vib * inv); v->ph2 = advance(v->ph2, 2.f * f * vib * inv);
              x += 0.22f * fsin01(v->ph2);
              f32 nz = v->bp.run(0, noiseAt(v->npos)) * 0.05f; v->npos += 1.0;
              s = v->lp.run(0, x + nz); break;
            }
            default: {  // drop: sine that settles from a fifth above
              f32 g = age / 0.07f; if (g > 1) g = 1;
              f32 fi = f * 1.5f * fexp2(-0.5849625f * g);
              v->ph1 = advance(v->ph1, fi * inv); v->ph2 = advance(v->ph2, 3.f * f * inv);
              s = fsin01(v->ph1) + 0.12f * fsin01(v->ph2); break;
            }
          }
          s *= ev_;
          moteL[n] += s * v->gl; moteR[n] += s * v->gr;
        }
        break;
      }
      case V_TONE: {
        f32 gk = 0; f32 f0 = v->f;
        bool glide = v->f2 > 0.f && v->glideT > 0.f;
        if (glide) gk = (f32)js_log((f64)v->f2 / (f64)v->f) / v->glideT;     // per second
        for (int n = 0; n < m; n++) {
          f32 age = (f32)(v->age + n * inv);
          f32 fi = f0; if (glide) { f32 q = age < v->glideT ? age : v->glideT; fi = f0 * fexp(gk * q); }
          f32 ev_ = age < v->att ? 0.0001f + (v->peak - 0.0001f) * age / v->att : v->peak * fexp(-(age - v->att) / v->tc);
          v->ph1 = advance(v->ph1, fi * inv);
          f32 s;
          if (v->wave == 1) { f32 p = v->ph1; s = p < 0.25f ? 4 * p : p < 0.75f ? 2 - 4 * p : 4 * p - 4; } else s = fsin01(v->ph1);
          s *= ev_;
          accL[n] += s * v->gl; accR[n] += s * v->gr;
          if (v->send > 0) { sendL[n] += s * v->send; }
        }
        break;
      }
      case V_KNOCK: {
        for (int n = 0; n < m; n++) {
          f32 age = (f32)(v->age + n * inv);
          f32 ev_ = age < 0.002f ? v->peak * age / 0.002f : v->peak * fexp(-(age - 0.002f) / 0.012f);
          f32 s = v->lp.run(0, noiseAt(v->npos)) * ev_; v->npos += 1.0;
          accL[n] += s * v->gl; accR[n] += s * v->gr;
          if (v->send > 0) sendL[n] += s * v->send;
        }
        break;
      }
      case V_GUST: {
        f32 a0 = (f32)v->age; f32 q = a0 < 3.6f ? a0 : 3.6f;
        v->bp.set(v->f * fexp((f32)js_log((f64)v->f2 / (f64)v->f) * q / 3.6f), 1.1f, 0);
        f32 pq = a0 < 4.f ? a0 / 4.f : 1.f; f32 gl, gr; panGains(v->pan0 + (v->pan1 - v->pan0) * pq, &gl, &gr);
        for (int n = 0; n < m; n++) {
          f32 age = (f32)(v->age + n * inv);
          f32 ev_ = age < 1.4f ? v->level * age / 1.4f : age < 1.6f ? v->level : v->level * fexp(-(age - 1.6f) / 0.9f);
          f32 s = v->bp.run(0, noiseAt(v->npos)) * ev_; v->npos += 1.0;
          accL[n] += s * gl; accR[n] += s * gr;
          if (v->send > 0) sendL[n] += s * v->send;
        }
        break;
      }
      case V_SWELL: {
        for (int n = 0; n < m; n++) {
          f32 age = (f32)(v->age + n * inv);
          f32 ev_ = age < 2.6f ? 0.0001f + (v->level - 0.0001f) * age / 2.6f : age < 3.0f ? v->level : v->level * fexp(-(age - 3.0f) / 1.5f);
          f32 dt_ = v->f * inv; v->ph1 = advance(v->ph1, dt_); v->ph2 = advance(v->ph2, 2.f * dt_);
          f32 x = sawOsc(v->ph1, dt_) + 0.5f * fsin01(v->ph2);
          f32 s = v->lp.run(0, x) * ev_;
          accL[n] += s * v->gl; accR[n] += s * v->gr;
          if (v->send > 0) sendL[n] += s * v->send;
        }
        break;
      }
      case V_FARBELL: {
        f32 fb = v->f; f32 a0 = (f32)v->age; f32 mgv = fb * 0.08f + fb * 1.12f * fexp(-a0 / 0.5f);
        for (int n = 0; n < m; n++) {
          f32 age = (f32)(v->age + n * inv);
          f32 ev_ = age < 0.004f ? 0.0001f + (v->level - 0.0001f) * age / 0.004f : v->level * fexp(-(age - 0.004f) / 1.6f);
          f32 mod = fsin01(v->ph2); v->ph2 = advance(v->ph2, 3.5f * fb * inv);
          v->ph1 = v->ph1 + (fb + mgv * mod) * inv; v->ph1 -= (f32)(int)v->ph1;
          f32 s = v->lp.run(0, fsin01(v->ph1)) * ev_;
          accL[n] += s * v->gl; accR[n] += s * v->gr;
          if (v->send > 0) sendL[n] += s * v->send;
        }
        break;
      }
      case V_CALL: {
        f32 tcd = v->dur * 0.5f;
        for (int n = 0; n < m; n++) {
          f32 age = (f32)(v->age + n * inv);
          f32 ev_ = age < 0.12f ? 0.0001f + (v->level - 0.0001f) * age / 0.12f : age < 0.2f ? v->level : v->level * fexp(-(age - 0.2f) / tcd);
          f32 vib = cents(6.f * fsin01(v->phv)); v->phv = advance(v->phv, 5.f * inv);
          v->ph1 = advance(v->ph1, v->f * vib * inv);
          f32 s = v->lp.run(0, fsin01(v->ph1)) * ev_;
          accL[n] += s * v->gl; accR[n] += s * v->gr;
          if (v->send > 0) sendL[n] += s * v->send;
        }
        break;
      }
      case V_GRIT: {
        f32 ratio = (f32)js_log(0.0001 / (f64)v->peak);
        for (int n = 0; n < m; n++) {
          f32 age = (f32)(v->age + n * inv);
          f32 ev_ = age < 0.001f ? v->peak * age / 0.001f : v->peak * fexp(ratio * (age - 0.001f) / (v->dur - 0.001f));
          f32 s = v->bp.run(0, noiseAt(v->npos)) * ev_; v->npos += 1.0;
          texL[n] += s * v->gl; texR[n] += s * v->gr;
        }
        break;
      }
      default: break;
    }
    v->age += m * (f64)inv;
    if (v->age >= v->endAge) v->on = false;
  }
}

static void renderBed(int m) {
  f32 inv = 1.f / SR;
  f32 slow = fsin01(slowPh);
  // ---- drone
  {
    f32 fS = par[P_DSINE].step(m), fW = par[P_DSAW].step(m), fF = par[P_DFIFTH].step(m), fU = par[P_DSUB].step(m);
    f32 gSo = par[P_GSINE].step(m), gWo = par[P_GSAW].step(m), gUo = par[P_GSUB].step(m), lpo = par[P_DRONELP].step(m);
    (void)fS; (void)fW; (void)fF; (void)fU;
    f32 fs = par[P_DSINE].v, fw = par[P_DSAW].v * cents(4.f + 6.f * fsin01(droneDetPh)), ff = par[P_DFIFTH].v, fu = par[P_DSUB].v;
    f32 gS1 = par[P_GSINE].v, gW1 = par[P_GSAW].v, gU1 = par[P_GSUB].v;
    droneLp.set(par[P_DRONELP].v, 0.5f, 0); (void)lpo;
    for (int n = 0; n < m; n++) {
      f32 k = (f32)(n + 1) / m;
      f32 gS = gSo + (gS1 - gSo) * k, gW = gWo + (gW1 - gWo) * k, gU = gUo + (gU1 - gUo) * k;
      phDSine = advance(phDSine, fs * inv); phDSaw = advance(phDSaw, fw * inv); phDFifth = advance(phDFifth, ff * inv); phDSub = advance(phDSub, fu * inv);
      f32 saw = sawOsc(phDSaw, fw * inv);
      f32 x = gS * fsin01(phDSine) + droneLp.run(0, saw) * gW + 0.1f * fsin01(phDFifth) + gU * fsin01(phDSub);
      droneL[n] += x; droneR[n] += x;
    }
    droneDetPh = advance(droneDetPh, 0.045f * m * inv);
  }
  // ---- pad: five slots, two crossfading sub-voices each
  for (int i = 0; i < 5; i++) {
    f32 xfo[2], xf1[2], sxo[2], sx1[2], fq[2];
    for (int j = 0; j < 2; j++) {
      par[P_SUBF + i * 2 + j].step(m); fq[j] = par[P_SUBF + i * 2 + j].v;
      xfo[j] = par[P_SUBXF + i * 2 + j].step(m); xf1[j] = par[P_SUBXF + i * 2 + j].v;
      sxo[j] = par[P_SUBSX + i * 2 + j].step(m); sx1[j] = par[P_SUBSX + i * 2 + j].v;
    }
    f32 lpo = par[P_PADLP + i].step(m); (void)lpo;
    f32 sgo = par[P_PADSG + i].step(m), sg1 = par[P_PADSG + i].v;
    padLp[i].set(par[P_PADLP + i].v * cents(260.f * slow), 0.6f, 0);
    f32 detA = cents(-8.f + i * 1.5f), detB = cents(7.f - i);
    f32 vg0 = 0.55f + 0.3f * fsin01(lfoV[i]), sv0 = 0.5f + 0.5f * fsin01(lfoS[i]);
    for (int n = 0; n < m; n++) {
      f32 k = (f32)(n + 1) / m, mix = 0, shim = 0;
      for (int j = 0; j < 2; j++) {
        f32 xf = xfo[j] + (xf1[j] - xfo[j]) * k, sx = sxo[j] + (sx1[j] - sxo[j]) * k;
        SubV& sv = sub[i][j];
        f32 fa = fq[j] * detA * inv, fb = fq[j] * detB * inv;
        sv.pa = advance(sv.pa, fa); sv.pb = advance(sv.pb, fb); sv.ps = advance(sv.ps, 4.f * fq[j] * inv);
        if (xf > 1e-5f) { f32 p = sv.pb; f32 tri = p < 0.25f ? 4 * p : p < 0.75f ? 2 - 4 * p : 4 * p - 4; mix += xf * (0.75f * sawOsc(sv.pa, fa) + 0.8f * tri); }
        if (sx > 1e-5f) shim += sx * fsin01(sv.ps);
      }
      f32 y = padLp[i].run(0, mix) * vg0;
      f32 sg = sgo + (sg1 - sgo) * k;
      f32 ys = shim * sg * sv0;
      padL[n] += y * padPanLv[i][0] + ys * padPanSv[i][0];
      padR[n] += y * padPanLv[i][1] + ys * padPanSv[i][1];
    }
    lfoV[i] = advance(lfoV[i], (0.035f + 0.017f * i) * m * inv);
    lfoS[i] = advance(lfoS[i], (0.08f + 0.03f * i) * m * inv);
  }
  slowPh = advance(slowPh, 0.021f * m * inv);
  // ---- air: two sweeping bands of noise
  for (int k = 0; k < 2; k++) {
    f32 go = par[P_WG + k].step(m), g1 = par[P_WG + k].v; par[P_WBP + k].step(m);
    f32 lf = fsin01(windLfo[k]);
    windBp[k].set(par[P_WBP + k].v + lf * 160.f * (k ? 1.9f : 1.0f), 0.7f, 0);
    f32 rate = 0.9f + 0.2f * k;
    for (int n = 0; n < m; n++) {
      f32 g = go + (g1 - go) * (f32)(n + 1) / m;
      f32 s = windBp[k].run(0, noiseAt(windPos[k])) * g; windPos[k] += rate;
      texL[n] += s * windPan[k][0]; texR[n] += s * windPan[k][1];
    }
    windLfo[k] = advance(windLfo[k], (k ? 0.051f : 0.037f) * m * inv);
  }
}

static f32 mixG(Par& p, int m, f32* g0) { *g0 = p.step(m); return p.v; }

static void renderBlock(int m, f32* oL, f32* oR) {
  for (int n = 0; n < m; n++) {
    padL[n] = padR[n] = droneL[n] = droneR[n] = texL[n] = texR[n] = moteL[n] = moteR[n] = accL[n] = accR[n] = sendL[n] = sendR[n] = 0;
    busL[n] = busR[n] = revL[n] = revR[n] = dlyL[n] = dlyR[n] = 0;
  }
  renderBed(m);
  renderVoices(m, 0);
  // ---- source buses into the main bus, the reverb send and the echo
  f32 g0, g1;
  g1 = mixG(par[P_PADBUS], m, &g0);
  for (int n = 0; n < m; n++) { f32 g = g0 + (g1 - g0) * (f32)(n + 1) / m; busL[n] += g * padL[n]; busR[n] += g * padR[n]; revL[n] += 0.5f * g * padL[n]; revR[n] += 0.5f * g * padR[n]; }
  g1 = mixG(par[P_DRONEBUS], m, &g0);
  for (int n = 0; n < m; n++) { f32 g = g0 + (g1 - g0) * (f32)(n + 1) / m; busL[n] += g * droneL[n]; busR[n] += g * droneR[n]; revL[n] += 0.15f * g * droneL[n]; revR[n] += 0.15f * g * droneR[n]; }
  g1 = mixG(par[P_TEXBUS], m, &g0);
  for (int n = 0; n < m; n++) { f32 g = g0 + (g1 - g0) * (f32)(n + 1) / m; busL[n] += g * texL[n]; busR[n] += g * texR[n]; revL[n] += 0.35f * g * texL[n]; revR[n] += 0.35f * g * texR[n]; }
  g1 = mixG(par[P_MOTEBUS], m, &g0);
  for (int n = 0; n < m; n++) { f32 g = g0 + (g1 - g0) * (f32)(n + 1) / m; f32 l = g * moteL[n], r = g * moteR[n]; busL[n] += l; busR[n] += r; revL[n] += 0.9f * l; revR[n] += 0.9f * r; dlyL[n] += l; dlyR[n] += r; }
  g1 = mixG(par[P_ACCBUS], m, &g0);
  for (int n = 0; n < m; n++) { f32 g = g0 + (g1 - g0) * (f32)(n + 1) / m; busL[n] += g * accL[n]; busR[n] += g * accR[n]; revL[n] += 0.5f * g * accL[n] + sendL[n]; revR[n] += 0.5f * g * accR[n] + sendL[n]; }
  // ---- ping-pong echo
  {
    f32 w0, w1; w1 = mixG(par[P_DLYWET], m, &w0);
    dlyFb.set(2600.f, 0.4f, 0);
    f32 pl_gl = (f32)js_cos(0.2f * PI * 0.5f), pl_gr = (f32)js_sin(0.2f * PI * 0.5f);   // pan -0.8
    f32 pr_gl = (f32)js_cos(0.8f * PI * 0.5f), pr_gr = (f32)js_sin(0.8f * PI * 0.5f);   // pan +0.8
    for (int n = 0; n < m; n++) {
      f32 w = w0 + (w1 - w0) * (f32)(n + 1) / m;
      // stage 1 (0.46 s)
      f32 d1L = dlyBufL[0][dlyPosL], d1R = dlyBufR[0][dlyPosL];
      // stage 2 (0.69 s), fed by the low-passed stage 1
      f32 fL = dlyFb.run(0, d1L), fR = dlyFb.run(1, d1R);
      f32 d2L = dlyBufL[1][dlyPosR], d2R = dlyBufR[1][dlyPosR];
      dlyBufL[1][dlyPosR] = fL; dlyBufR[1][dlyPosR] = fR;
      dlyBufL[0][dlyPosL] = dlyL[n] + 0.4f * d2L; dlyBufR[0][dlyPosL] = dlyR[n] + 0.4f * d2R;
      if (++dlyPosL >= dlyLenL) dlyPosL = 0; if (++dlyPosR >= dlyLenR) dlyPosR = 0;
      f32 aL, aR, bL, bR;
      pan2(d1L, d1R, pl_gl, pl_gr, true, &aL, &aR);           // left echo, panned to -0.8
      pan2(d2L, d2R, pr_gl, pr_gr, false, &bL, &bR);          // right echo, panned to +0.8
      f32 eL = (aL + bL) * w, eR = (aR + bR) * w;
      busL[n] += eL; busR[n] += eR; revL[n] += 0.45f * eL; revR[n] += 0.45f * eR;
    }
  }
  // ---- reverbs
  if (impulsePending != 0.f) { revL[0] += impulsePending; revR[0] += impulsePending; impulsePending = 0; }
  {
    static f32 sL[MAXB], sR[MAXB], lL[MAXB], lR[MAXB];
    for (int n = 0; n < m; n++) sL[n] = sR[n] = lL[n] = lR[n] = 0;
    fdnS.process(revL, revR, sL, sR, m); fdnL.process(revL, revR, lL, lR, m);
    f32 s0, s1, l0, l1; s1 = mixG(par[P_WETS], m, &s0); l1 = mixG(par[P_WETL], m, &l0);
    for (int n = 0; n < m; n++) {
      f32 k = (f32)(n + 1) / m, ws = s0 + (s1 - s0) * k, wl = l0 + (l1 - l0) * k;
      busL[n] += sL[n] * ws + lL[n] * wl; busR[n] += sR[n] * ws + lR[n] * wl;
    }
  }
  // ---- master: filters, compressor, level
  if (dbgFlags & 1) { for (int n = 0; n < m; n++) { oL[n] = busL[n]; oR[n] = busR[n]; } return; }
  {
    f32 hi1, hi0 = par[P_EQHI].step(m); hi1 = par[P_EQHI].v; (void)hi0;
    f32 lo0 = par[P_EQLO].step(m); (void)lo0;
    mHp.set(38.f, 0.7f, 0); mEqLo.set(170.f, 1.f, par[P_EQLO].v); mEqHi.set(3000.f, 1.f, hi1); mLp.set(9000.f, 0.5f, 0);
    f32 pk = 0;
    for (int n = 0; n < m; n++) {
      f32 l = busL[n], r = busR[n];
      l = mHp.run(0, l); r = mHp.run(1, r); l = mEqLo.run(0, l); r = mEqLo.run(1, r); l = mEqHi.run(0, l); r = mEqHi.run(1, r); l = mLp.run(0, l); r = mLp.run(1, r);
      busL[n] = l; busR[n] = r;
      f32 a = fmax_(fabs_(l), fabs_(r)); if (a > pk) pk = a;
    }
    f32 targ = compGainDb(pk);                               // gain change in dB (<= 0)
    f32 tcs = targ < compEnvDb ? 0.04f : 0.3f;               // attack when the gain is dropping, release when it recovers
    f32 ca = fexp(-(f32)m / (tcs * SR)); f32 prevDb = compEnvDb; compEnvDb = targ + (compEnvDb - targ) * ca;
    f32 gA = (f32)js_pow(10.0, prevDb / 20.0) * compMakeup, gB = (f32)js_pow(10.0, compEnvDb / 20.0) * compMakeup;
    f32 mo = par[P_MASTER].step(m), m1 = par[P_MASTER].v;
    for (int n = 0; n < m; n++) {
      f32 k = (f32)(n + 1) / m, g = (gA + (gB - gA) * k) * (mo + (m1 - mo) * k);
      oL[n] = busL[n] * g; oR[n] = busR[n] * g;
    }
  }
}

extern "C" {
void render(f64 frame0, int n) {
  int pos = 0;
  while (pos < n) {
    f64 cur = frame0 + pos;
    while (evn > 0 && evq[0].frame <= cur + 0.5) {
      applyEvent(evq[0]);
      for (int i = 1; i < evn; i++) evq[i - 1] = evq[i];
      evn--;
    }
    int m = n - pos; if (m > MAXB) m = MAXB;
    if (evn > 0) { f64 d = evq[0].frame - cur; int di = (int)d; if (di < 1) di = 1; if (di < m) m = di; }
    renderBlock(m, outBufL + 0, outBufR + 0);
    // copy into the caller's block through the exported buffers
    for (int i = 0; i < m; i++) { hostL[pos + i] = outBufL[i]; hostR[pos + i] = outBufR[i]; }
    pos += m;
  }
}
}

static f32 noiseStore[96000 * 4 + 8];
static f32 fdnStoreS[NL * 12000]; static f32 fdnStoreL[NL * 12000];
static f32 dlyStore[4][66300 + 8];
static f32 sineInit = 0;

extern "C" {
f32* hostOutL() { return hostL; }
f32* hostOutR() { return hostR; }
int version() { return 1; }
void setDbg(int f) { dbgFlags = f; }
int pid(int w) { switch (w) { case 0: return P_PADLP; case 1: return P_PADSG; case 2: return P_SUBF; case 3: return P_SUBXF; case 4: return P_SUBSX; case 5: return P_WG; case 6: return P_WBP; default: return P_COUNT; } }

void init(f32 sr, f32 rtS, f32 rtL, f32 dampS, f32 dampL, f32 gainS, f32 gainL) {
  SR = sr;
  for (int i = 0; i <= 2049; i++) sinTab[i] = (f32)js_sin(6.283185307179586 * i / 2048.0);
  // noise: same pink-ish recipe as the original
  noiseLen = (int)(sr * 4); if (noiseLen > 96000 * 4) noiseLen = 96000 * 4; noiseBuf = noiseStore;
  mulberryState = 777;
  f32 b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (int i = 0; i < noiseLen; i++) {
    f32 w = mulberryNext() * 2.f - 1.f;
    b0 = 0.99886f * b0 + w * 0.0555179f; b1 = 0.99332f * b1 + w * 0.0750759f; b2 = 0.969f * b2 + w * 0.153852f;
    b3 = 0.8665f * b3 + w * 0.3104856f; b4 = 0.55f * b4 + w * 0.5329522f; b5 = -0.7616f * b5 - w * 0.016898f;
    noiseBuf[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362f) * 0.11f; b6 = w * 0.115926f;
  }
  for (int i = 0; i < P_COUNT; i++) { par[i].v = par[i].t = 0; par[i].tc = 0; }
  par[P_MASTER].v = par[P_MASTER].t = 0;
  par[P_WETS].v = par[P_WETS].t = 0.3f;
  par[P_DLYWET].v = par[P_DLYWET].t = 0.3f;
  par[P_MOTEBUS].v = par[P_MOTEBUS].t = 1; par[P_ACCBUS].v = par[P_ACCBUS].t = 1; par[P_PADBUS].v = par[P_PADBUS].t = 1;
  par[P_DRONEBUS].v = par[P_DRONEBUS].t = 1; par[P_TEXBUS].v = par[P_TEXBUS].t = 1;
  par[P_DRONELP].v = par[P_DRONELP].t = 300.f;
  par[P_GSUB].v = par[P_GSUB].t = 0.2f; par[P_GSINE].v = par[P_GSINE].t = 0.5f; par[P_GSAW].v = par[P_GSAW].t = 0.2f;
  par[P_DSINE].v = par[P_DSINE].t = 73.4f; par[P_DSAW].v = par[P_DSAW].t = 73.4f; par[P_DFIFTH].v = par[P_DFIFTH].t = 110.f; par[P_DSUB].v = par[P_DSUB].t = 36.7f;
  for (int i = 0; i < 5; i++) {
    par[P_PADLP + i].v = par[P_PADLP + i].t = 900.f;
    for (int j = 0; j < 2; j++) {
      par[P_SUBF + i * 2 + j].v = par[P_SUBF + i * 2 + j].t = 220.f;
      par[P_SUBXF + i * 2 + j].v = par[P_SUBXF + i * 2 + j].t = j == 0 ? 1.f : 0.f;
      par[P_SUBSX + i * 2 + j].v = par[P_SUBSX + i * 2 + j].t = j == 0 ? 1.f : 0.f;
      sub[i][j].pa = sub[i][j].pb = sub[i][j].ps = 0;
    }
    padLp[i].init(LP); lfoV[i] = lfoS[i] = 0;
    panGains((i - 2) * 0.3f, &padPanLv[i][0], &padPanLv[i][1]);
    panGains((2 - i) * 0.35f, &padPanSv[i][0], &padPanSv[i][1]);
  }
  for (int k = 0; k < 2; k++) { par[P_WG + k].v = par[P_WG + k].t = 0; par[P_WBP + k].v = par[P_WBP + k].t = 500.f; windBp[k].init(BP); windPos[k] = (k * 1.7f) * sr; windLfo[k] = 0; panGains(k ? 0.6f : -0.6f, &windPan[k][0], &windPan[k][1]); }
  droneLp.init(LP); phDSine = phDSaw = phDFifth = phDSub = 0; slowPh = 0; droneDetPh = 0;
  mHp.init(HP); mEqLo.init(LS); mEqHi.init(HS); mLp.init(LP); compEnvDb = 0;
  compSetup();
  for (int i = 0; i < NV; i++) voices[i].on = false;
  evn = 0; clockFrames = 0; impulsePending = 0;
  fdnMemPer = 12000;
  fdnS.init(rtS, 1.0f, dampS, 1.f, gainS, fdnStoreS, fdnMemPer);
  fdnL.init(rtL, 1.6f, dampL, 1.f, gainL, fdnStoreL, fdnMemPer);
  dlyLenL = (int)(0.46f * sr); dlyLenR = (int)(0.69f * sr); if (dlyLenR > 66300) dlyLenR = 66300; if (dlyLenL > 66300) dlyLenL = 66300;
  dlyBufL[0] = dlyStore[0]; dlyBufR[0] = dlyStore[1]; dlyBufL[1] = dlyStore[2]; dlyBufR[1] = dlyStore[3];
  for (int a = 0; a < 4; a++) for (int i = 0; i < 66300; i++) dlyStore[a][i] = 0;
  dlyPosL = dlyPosR = 0; dlyFb.init(LP);
}
}
