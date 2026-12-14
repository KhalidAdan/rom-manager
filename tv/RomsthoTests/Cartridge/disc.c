// A PSP game small enough to read, so tests need nobody's disc. It does what
// cartridge.s does on the smaller consoles: the screen is one colour, and each
// press of Circle moves on to the next one, plays a note, and writes how many
// presses there have been to the memory stick. At the top there's a white
// line, which goes where the stick points.
//
// It's drawn by the PSP's graphics chip, as real games are: that's the part
// that is different from the small consoles.
//
// Made into disc.iso by make-disc.sh.

typedef unsigned int u32;

struct Buttons { u32 time, held; unsigned char stickX, stickY, unused[6]; };
#define CIRCLE 0x2000

// What the PSP's own software does for a game. disc-start.s says where to find it.
int sceDisplaySetMode(int, int, int), sceDisplaySetFrameBuf(void *, int, int, int), sceDisplayWaitVblankStart(void);
int sceGeListEnQueue(const void *, const void *, int, void *), sceGeDrawSync(int);
int sceCtrlSetSamplingMode(int), sceCtrlPeekBufferPositive(struct Buttons *, int);
int sceAudioChReserve(int, int, int), sceAudioOutput(int, int, const void *);
int sceIoOpen(const char *, int, int), sceIoRead(int, void *, int), sceIoWrite(int, const void *, int), sceIoClose(int), sceIoMkdir(const char *, int);

static const char folder[] = "ms0:/PSP/SAVEDATA/ROMS00001DATA";
static const char file[] = "ms0:/PSP/SAVEDATA/ROMS00001DATA/PRESSES.BIN";

// ---- Drawing: a list of orders for the graphics chip, each a number and a value ----

static u32 orders[64] __attribute__((aligned(16)));
static struct Corner { u32 colour; float x, y, z; } corners[4] __attribute__((aligned(16)));
static u32 *next;

static void order(u32 number, u32 value) { *next++ = number << 24 | (value & 0xFFFFFF); }

static void rectangle(struct Corner *corner, u32 colour, float left, float right, float bottom) {
  corner[0] = (struct Corner){ colour, left, 0, 0 };
  corner[1] = (struct Corner){ colour, right, bottom, 0 };
  order(0x10, (u32)corner >> 24 << 16);    // where its corners are
  order(0x01, (u32)corner);
  order(0x12, 1 << 23 | 3 << 7 | 7 << 2);  // each a colour, and a place on the screen
  order(0x04, 6 << 16 | 2);                // draw what's between them
}

static void draw(u32 colour, float line) {
  next = orders;
  order(0x9C, 0); order(0x9D, 512); order(0xD2, 3);    // onto the screen, 32 bits a pixel
  order(0x15, 0); order(0x16, 271 << 10 | 479);        // all of it
  order(0xD4, 0); order(0xD5, 271 << 10 | 479);
  order(0xD3, 1 | 1 << 8);                             // whatever was there before
  rectangle(corners, colour, 0, 480, 272);
  order(0xD3, 0);
  rectangle(corners + 2, 0xFFFFFFFF, line, line + 4, 136);
  order(0x0F, 0); order(0x0C, 0);                      // that's all
  sceGeListEnQueue(orders, 0, -1, 0);
  sceGeDrawSync(0);
}

// ---- The game ----

static const u32 colours[] = { 0xFF803020, 0xFF208030, 0xFF203080, 0xFF808020 };
static short note[768 * 2], silence[768 * 2];

int start(void) {
  struct Buttons buttons;
  unsigned char save[2] = { 'R', 0 };
  int saved = sceIoOpen(file, 1, 0);
  if (saved >= 0) {
    sceIoRead(saved, save, 2);
    sceIoClose(saved);
  }
  for (int i = 0; i < 768 * 2; i++) note[i] = i / 2 % 96 < 48 ? 6000 : -6000;

  sceDisplaySetMode(0, 480, 272);
  sceDisplaySetFrameBuf((void *)0x04000000, 512, 3, 1);
  sceCtrlSetSamplingMode(1);                           // the stick too
  int speaker = sceAudioChReserve(-1, 768, 0), ringing = 0;
  u32 before = 0;
  for (;;) {
    sceCtrlPeekBufferPositive(&buttons, 1);
    if (buttons.held & ~before & CIRCLE) {
      save[1]++;
      ringing = 8;
      sceIoMkdir(folder, 0777);
      int to = sceIoOpen(file, 2 | 0x200 | 0x400, 0777);
      sceIoWrite(to, save, 2);
      sceIoClose(to);
    }
    before = buttons.held;
    if (ringing) ringing--;
    sceAudioOutput(speaker, 0x8000, ringing ? note : silence);
    draw(colours[save[1] & 3], (float)(buttons.stickX * 476 / 255));
    sceDisplayWaitVblankStart();
  }
}
