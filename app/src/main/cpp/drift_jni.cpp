// Android side of Drift: opens an Oboe output stream, feeds it from drift_core, and exposes a few calls to Java.
#include <jni.h>
#include <android/log.h>
#include <oboe/Oboe.h>

#include <atomic>
#include <cstdio>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

#include "drift_core.h"

#define TAG "Drift"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

namespace {

constexpr int kWantedRate = 48000;                 // the engine's delay lines are sized for 48 kHz; the system converts if the hardware differs

std::mutex g_lock;                                 // guards the stream pointer and open/close
std::shared_ptr<oboe::AudioStream> g_stream;
std::atomic<bool> g_wantSound{false};              // true between start() and pause()/destroy()
std::atomic<int> g_reopens{0};

bool openStream();

class Callbacks : public oboe::AudioStreamDataCallback, public oboe::AudioStreamErrorCallback {
 public:
  oboe::DataCallbackResult onAudioReady(oboe::AudioStream*, void* audioData, int32_t numFrames) override {
    drift::render(static_cast<float*>(audioData), numFrames);
    return oboe::DataCallbackResult::Continue;
  }
  // The stream was closed under us (headphones unplugged, audio service restarted...): open a new one and carry on.
  void onErrorAfterClose(oboe::AudioStream*, oboe::Result error) override {
    LOGE("stream error: %s", oboe::convertToText(error));
    if (!g_wantSound.load()) return;
    std::thread([] {
      std::lock_guard<std::mutex> lk(g_lock);
      if (!g_wantSound.load()) return;
      g_stream.reset();
      if (openStream() && g_stream) {
        g_reopens.fetch_add(1);
        g_stream->requestStart();
      }
    }).detach();
  }
};

std::shared_ptr<Callbacks> g_callbacks = std::make_shared<Callbacks>();

// Caller holds g_lock.
bool openStream() {
  oboe::AudioStreamBuilder b;
  b.setDirection(oboe::Direction::Output)
      ->setPerformanceMode(oboe::PerformanceMode::PowerSaving)   // bigger buffers, fewer deadlines: this is background music, not an instrument
      ->setSharingMode(oboe::SharingMode::Shared)
      ->setFormat(oboe::AudioFormat::Float)
      ->setChannelCount(oboe::ChannelCount::Stereo)
      ->setSampleRate(kWantedRate)
      ->setSampleRateConversionQuality(oboe::SampleRateConversionQuality::Medium)
      ->setUsage(oboe::Usage::Media)
      ->setContentType(oboe::ContentType::Music)
      ->setDataCallback(g_callbacks)
      ->setErrorCallback(g_callbacks);
  oboe::Result r = b.openStream(g_stream);
  if (r != oboe::Result::OK || !g_stream) {
    LOGE("openStream failed: %s", oboe::convertToText(r));
    g_stream.reset();
    return false;
  }
  // a few bursts of cushion
  int32_t burst = g_stream->getFramesPerBurst();
  if (burst > 0) g_stream->setBufferSizeInFrames(burst * 4);
  LOGI("stream open: api=%s rate=%d burst=%d buffer=%d channels=%d", oboe::convertToText(g_stream->getAudioApi()),
       g_stream->getSampleRate(), burst, g_stream->getBufferSizeInFrames(), g_stream->getChannelCount());
  return true;
}

void closeStream() {
  if (g_stream) {
    g_stream->stop();
    g_stream->close();
    g_stream.reset();
  }
}

std::shared_ptr<oboe::AudioStream> currentStream() {
  std::lock_guard<std::mutex> lk(g_lock);
  return g_stream;
}

}  // namespace

extern "C" {

// Opens the audio stream (paused) and sets the engine up at its sample rate. Returns that rate, or a negative number on failure.
JNIEXPORT jint JNICALL Java_app_drift_ambient_NativeAudio_create(JNIEnv*, jclass, jint /*wantedRate*/, jdouble rtS, jdouble rtL,
                                                                 jdouble dampS, jdouble dampL, jdouble gainS, jdouble gainL) {
  std::lock_guard<std::mutex> lk(g_lock);
  g_wantSound.store(false);
  closeStream();
  if (!openStream()) return -1;
  int sr = g_stream->getSampleRate();
  drift::create(sr, (float)rtS, (float)rtL, (float)dampS, (float)dampL, (float)gainS, (float)gainL);
  return sr;
}

JNIEXPORT jboolean JNICALL Java_app_drift_ambient_NativeAudio_start(JNIEnv*, jclass) {
  std::lock_guard<std::mutex> lk(g_lock);
  if (!g_stream) return JNI_FALSE;
  g_wantSound.store(true);
  oboe::Result r = g_stream->requestStart();
  if (r != oboe::Result::OK) LOGE("requestStart: %s", oboe::convertToText(r));
  return r == oboe::Result::OK ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL Java_app_drift_ambient_NativeAudio_pause(JNIEnv*, jclass) {
  std::lock_guard<std::mutex> lk(g_lock);
  g_wantSound.store(false);
  if (g_stream) g_stream->requestPause();
}

JNIEXPORT void JNICALL Java_app_drift_ambient_NativeAudio_destroy(JNIEnv*, jclass) {
  std::lock_guard<std::mutex> lk(g_lock);
  g_wantSound.store(false);
  closeStream();
}

JNIEXPORT jint JNICALL Java_app_drift_ambient_NativeAudio_send(JNIEnv* env, jclass, jstring csv) {
  if (!csv) return 0;
  const char* s = env->GetStringUTFChars(csv, nullptr);
  if (!s) return 0;
  int n = drift::push(s);
  env->ReleaseStringUTFChars(csv, s);
  return n;
}

JNIEXPORT jdouble JNICALL Java_app_drift_ambient_NativeAudio_now(JNIEnv*, jclass) { return drift::now(); }

JNIEXPORT jint JNICALL Java_app_drift_ambient_NativeAudio_underruns(JNIEnv*, jclass) {
  auto s = currentStream();
  if (!s) return -1;
  auto r = s->getXRunCount();
  return r.error() == oboe::Result::OK ? r.value() : -1;
}

// Average render time per callback and the callback's length, in milliseconds, since the last call (negative if there was no callback).
static double g_lastCpu = -1, g_lastBlock = 0;
JNIEXPORT jdouble JNICALL Java_app_drift_ambient_NativeAudio_cpuMs(JNIEnv*, jclass) {
  double a, b;
  if (drift::takeStats(&a, &b)) { g_lastCpu = a; g_lastBlock = b; }
  return g_lastCpu;
}
JNIEXPORT jdouble JNICALL Java_app_drift_ambient_NativeAudio_blockMs(JNIEnv*, jclass) { return g_lastBlock; }

JNIEXPORT jstring JNICALL Java_app_drift_ambient_NativeAudio_info(JNIEnv* env, jclass) {
  auto s = currentStream();
  char buf[320];
  if (!s) snprintf(buf, sizeof buf, "no stream");
  else
    snprintf(buf, sizeof buf, "api=%s rate=%d burst=%d buffer=%d capacity=%d perf=%s sharing=%s state=%s reopens=%d dropped_events=%u",
             oboe::convertToText(s->getAudioApi()), s->getSampleRate(), s->getFramesPerBurst(), s->getBufferSizeInFrames(),
             s->getBufferCapacityInFrames(), oboe::convertToText(s->getPerformanceMode()), oboe::convertToText(s->getSharingMode()),
             oboe::convertToText(s->getState()), g_reopens.load(), drift::dropped());
  return env->NewStringUTF(buf);
}

}  // extern "C"
