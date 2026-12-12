"""Makes cartridge.gb and cartridge.sfc: what cartridge.s is for the Game Boy
Advance, for the Game Boy and the SNES. Each press of A changes the shade of
the screen and adds one to the battery save, which is 'R' and then the count.

Neither console's assembler comes with a Mac, so these are written in the
bytes the consoles read, with what each does beside it. Run it from anywhere:

    python3 tv/RomsthoTests/Cartridge/make-small-cartridges.py
"""

from pathlib import Path

here = Path(__file__).parent


def assemble(*lines):
    """Bytes as hex, "name:" for a place, and ">name" for a short jump to one."""
    places, code = {}, []
    for line in lines:
        for word in line.split():
            if word.endswith(":"):
                places[word[:-1]] = len(code)
            else:
                code.append(word)
    return bytes(
        (places[word[1:]] - at - 1) & 0xFF if word.startswith(">") else int(word, 16)
        for at, word in enumerate(code)
    )


def game_boy():
    program = assemble(
        "F3",                           # di
        "3E 0A  EA 00 00",              # let the battery save be written
        "FA 00 A0  FE 52  28 >known",   # does it start with 'R'?
        "3E 52  EA 00 A0",              # if not: 'R', then no presses
        "AF  EA 01 A0",
        "known: 06 00",                 # b: was A down last time?
        "frame: F0 44  FE 90  20 >frame",  # wait for the picture to be drawn
        "3E 10  E0 00  F0 00  F0 00",   # ask for the buttons
        "2F  E6 01",                    # A is the first, and 0 when down
        "B8  28 >draw  47",             # no change since last time?
        "B7  28 >draw",                 # let go?
        "FA 01 A0  3C  EA 01 A0",       # one more press
        "draw: FA 01 A0  E6 03  E0 47", # the last two bits are the shade
        "drawn: F0 44  FE 90  28 >drawn",
        "18 >frame",
    )
    rom = bytearray(32 * 1024)
    rom[0x100:0x104] = assemble("00 C3 50 01")  # start at 0x150
    rom[0x134:0x13B] = b"ROMSTHO"
    rom[0x147:0x14A] = bytes([0x03, 0x00, 0x02])  # has a battery save, of 8 KB
    checksum = 0
    for byte in rom[0x134:0x14D]:
        checksum = (checksum - byte - 1) & 0xFF
    rom[0x14D] = checksum
    rom[0x150 : 0x150 + len(program)] = program
    return rom


def snes():
    program = assemble(
        "78  18  FB  E2 30",                # out of the mode it starts in
        "A9 8F  8D 00 21",                  # screen off
        "A9 01  8D 00 42",                  # read the controllers every frame
        "AF 00 00 70  C9 52  F0 >known",    # does the battery save start with 'R'?
        "A9 52  8F 00 00 70",               # if not: 'R', then no presses
        "A9 00  8F 01 00 70",
        "known: A2 00",                     # x: was A down last time?
        "frame: AD 12 42  29 80  F0 >frame",     # wait for the picture to be drawn
        "reading: AD 12 42  29 01  D0 >reading", # and for the controllers
        "AD 18 42  29 80  F0 >up",          # is A down?
        "E0 00  D0 >draw",                  # was it already?
        "A2 01",
        "AF 01 00 70  1A  8F 01 00 70",     # one more press
        "80 >draw",
        "up: A2 00",
        "draw: 9C 21 21",                   # the last two bits are how red it is
        "AF 01 00 70  29 03  0A 0A 0A  09 07",
        "8D 22 21  9C 22 21",
        "A9 0F  8D 00 21",                  # screen on
        "drawn: AD 12 42  29 80  D0 >drawn",
        "80 >frame",
    )
    rom = bytearray(32 * 1024)
    rom[: len(program)] = program
    rom[0x7FC0:0x7FD5] = b"ROMSTHO TEST".ljust(21)
    rom[0x7FD5:0x7FDA] = bytes([0x20, 0x02, 0x05, 0x03, 0x01])  # 32 KB, and a battery save of 8
    rom[0x7FDC:0x7FE0] = bytes([0xFF, 0xFF, 0x00, 0x00])
    rom[0x7FFC:0x7FFE] = bytes([0x00, 0x80])  # start at the beginning
    checksum = sum(rom) & 0xFFFF
    rom[0x7FDC:0x7FDE] = (checksum ^ 0xFFFF).to_bytes(2, "little")
    rom[0x7FDE:0x7FE0] = checksum.to_bytes(2, "little")
    return rom


(here / "cartridge.gb").write_bytes(game_boy())
(here / "cartridge.sfc").write_bytes(snes())
