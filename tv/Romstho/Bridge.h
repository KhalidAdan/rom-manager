#include "Emulator/libretro.h"

// Somewhere for a core to tell its story, which nobody reads. PPSSPP crashes
// without one, and Swift can't write a function that takes any number of things.
static void ignoreStory(enum retro_log_level level, const char *format, ...) {}
static inline void offerToListen(struct retro_log_callback *core) { core->log = ignoreStory; }
