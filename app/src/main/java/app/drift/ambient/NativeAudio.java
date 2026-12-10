package app.drift.ambient;

/** The C++ sound engine and its Oboe output stream (see app/src/main/cpp). All methods are static; there is one engine. */
final class NativeAudio {
    private NativeAudio() {}

    static {
        System.loadLibrary("drift");
    }

    /** Opens the audio stream (paused) and sets the engine up. Returns the sample rate, or a negative number if it failed. */
    static native int create(int wantedRate, double rtS, double rtL, double dampS, double dampL, double gainS, double gainL);

    static native boolean start();

    static native void pause();

    static native void destroy();

    /** Queues events: numbers separated by commas, twelve per event. Returns how many were queued. */
    static native int send(String csv);

    /** Seconds of audio rendered so far (the clock the page schedules against). */
    static native double now();

    /** Oboe's count of buffer underruns, or -1 if there is no stream. */
    static native int underruns();

    /** Average milliseconds spent rendering one callback since the last call, or -1. */
    static native double cpuMs();

    /** Length of a callback in milliseconds. */
    static native double blockMs();

    static native String info();
}
