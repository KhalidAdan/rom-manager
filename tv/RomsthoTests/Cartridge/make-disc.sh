#!/bin/sh
# Turns disc.c and disc-start.s into disc.iso. Xcode's compiler doesn't speak
# the PSP's processor, so it takes another: `brew install llvm lld`.
set -eu
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
clang="$(brew --prefix llvm)/bin/clang --target=mipsel-none-elf -march=mips2 -msingle-float -mno-abicalls -fno-pic"
linker=$(ls "$(brew --prefix)"/opt/lld*/bin/ld.lld | head -1)

$clang -c disc-start.s -o "$work/start.o"
$clang -G0 -O2 -ffreestanding -fno-builtin -Wno-incompatible-library-redeclaration -c disc.c -o "$work/disc.o"
cat > "$work/layout" <<'END'
ENTRY(start)
PHDRS { all PT_LOAD FLAGS(7); }
SECTIONS {
  . = 0x08804000; /* where a PSP puts the game */
  .text : { *(.text*) } :all
  .rodata.sceModuleInfo : { *(.rodata.sceModuleInfo) } :all
  .lib.stub : { *(.lib.stub) } :all
  .rodata : { *(.rodata .rodata.*) } :all
  .data : { *(.data*) } :all
  .bss : { *(.bss*) *(COMMON) } :all
  /DISCARD/ : { *(.MIPS.abiflags) *(.reginfo) *(.pdr) *(.comment) *(.mdebug*) *(.note*) }
}
END
"$linker" -m elf32ltsmip -s -T "$work/layout" -o "$work/EBOOT.BIN" "$work/start.o" "$work/disc.o"

# And a disc to put it on: a folder in a folder, a sheet about the game, and the game.
python3 -I - "$work/EBOOT.BIN" disc.iso <<'PY'
import struct, sys
SECTOR = 2048
program = open(sys.argv[1], "rb").read()

def sheet(facts):
    names, values, lines = b"", b"", b""
    for name, value in sorted(facts.items()):
        data = value.encode() + b"\0"
        lines += struct.pack("<HHIII", len(names), 0x0204, len(data), len(data) + -len(data) % 4, len(values))
        names += name.encode() + b"\0"
        values += data + bytes(-len(data) % 4)
    names += bytes(-len(names) % 4)
    start = 20 + len(lines)
    return struct.pack("<4sIIII", b"\0PSF", 0x101, start, start + len(names), len(facts)) + lines + names + values

about = sheet({"CATEGORY": "UG", "DISC_ID": "ROMS00001", "DISC_VERSION": "1.00", "PSP_SYSTEM_VER": "1.00", "TITLE": "ROMSTHO test"})

both = lambda number: struct.pack("<I", number) + struct.pack(">I", number)  # discs say every number twice
def entry(name, sector, length, folder=False):
    line = b"\0" + both(sector) + both(length) + bytes(7) + bytes([2 if folder else 0, 0, 0, 1, 0, 0, 1, len(name)]) + name
    line += bytes((len(line) + 1) % 2)
    return bytes([len(line) + 1]) + line
def folder(here, above, *inside):
    return b"".join([entry(b"\0", here, SECTOR, True), entry(b"\1", above, SECTOR, True), *inside]).ljust(SECTOR, b"\0")

outer, game, system, sheet_at, program_at = 18, 19, 20, 21, 22
sectors = program_at + -(-len(program) // SECTOR)
description = bytearray(SECTOR)
description[:7] = b"\1CD001\1"
description[8:72] = b"PSP GAME".ljust(32) + b"ROMSTHO TEST".ljust(32)
description[80:88] = both(sectors)
description[120:132] = struct.pack("<HHHHHH", 1, 0x100, 1, 0x100, SECTOR, 0x8)
description[156:190] = entry(b"\0", outer, SECTOR, True)
disc = bytes(16 * SECTOR) + bytes(description) + b"\xffCD001\1".ljust(SECTOR, b"\0")
disc += folder(outer, outer, entry(b"PSP_GAME", game, SECTOR, True))
disc += folder(game, outer, entry(b"PARAM.SFO", sheet_at, len(about)), entry(b"SYSDIR", system, SECTOR, True))
disc += folder(system, game, entry(b"EBOOT.BIN", program_at, len(program)))
disc += about.ljust(SECTOR, b"\0") + program + bytes(-len(program) % SECTOR)
open(sys.argv[2], "wb").write(disc)
print(f"disc.iso, {len(disc)} bytes")
PY
