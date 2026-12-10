cmake_minimum_required(VERSION 3.22.1)
project(drift LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Oboe comes from Gradle as a prefab package (see app/build.gradle)
find_package(oboe REQUIRED CONFIG)

add_library(drift SHARED drift_jni.cpp drift_core.cpp)

# The sound engine is always built optimised, whatever the Gradle build type: at -O0 it would be several times slower.
target_compile_options(drift PRIVATE -O2 -fvisibility=hidden -Wall
  -Wno-unused-function -Wno-unused-variable -Wno-parentheses -Wno-unused-but-set-variable)
# the same flags the WebAssembly build uses for the engine itself
set_source_files_properties(drift_core.cpp PROPERTIES COMPILE_OPTIONS "-ffast-math")

# Android 15 phones may use 16 KB memory pages
target_link_options(drift PRIVATE -Wl,-z,max-page-size=16384)

target_link_libraries(drift oboe::oboe log)
