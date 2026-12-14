# How CMake builds the PSP's emulator for the Apple TV, or for its simulator
# with TV_SDK=appletvsimulator. Used by build-cores.sh. PPSSPP has a file like
# this of its own (cmake/Toolchains/ios.cmake), but not for the simulator.
set(CMAKE_TRY_COMPILE_PLATFORM_VARIABLES TV_SDK TV_TARGET)
execute_process(COMMAND xcrun --sdk ${TV_SDK} --show-sdk-path OUTPUT_VARIABLE sdk OUTPUT_STRIP_TRAILING_WHITESPACE)

set(CMAKE_SYSTEM_NAME Darwin)
set(CMAKE_SYSTEM_VERSION 1)
set(CMAKE_SYSTEM_PROCESSOR aarch64)
set(CMAKE_OSX_SYSROOT ${sdk})
set(CMAKE_OSX_ARCHITECTURES arm64)
foreach(language C CXX ASM)
  set(CMAKE_${language}_FLAGS_INIT "-target ${TV_TARGET}")
endforeach()
set(CMAKE_SHARED_LINKER_FLAGS_INIT "-target ${TV_TARGET}")

# Look for libraries in there, never among this Mac's own
set(CMAKE_FIND_ROOT_PATH ${sdk})
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)

# What PPSSPP wants to hear about an Apple TV
set(IOS ON)
set(IOS_PLATFORM TVOS)
set(MOBILE_DEVICE ON)
set(USING_GLES2 ON)
set(OPENGL_LIBRARIES "-framework OpenGLES")
add_definitions(-DGL_ETC1_RGB8_OES=0 -U__STRICT_ANSI__)
