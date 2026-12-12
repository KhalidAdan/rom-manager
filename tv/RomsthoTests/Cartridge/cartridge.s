@ A Game Boy Advance game small enough to read, so tests need nobody's ROM.
@
@ The screen is one colour with a white line falling down it, so you can tell
@ it's running. Each press of A moves on to the next colour, plays a note, and
@ writes how many presses there have been to the battery save.
@
@ Made into cartridge.gba by make-cartridge.sh.

.syntax unified
.arm
.text
        b       start
        .fill   156, 1, 0               @ where Nintendo's logo goes. Emulators don't look.
        .ascii  "ROMSTHO TEST"          @ title
        .ascii  "TESTRT"                @ game and maker
        .byte   0x96, 0, 0              @ 0x96 marks a real cartridge
        .fill   11, 1, 0

start:  ldr     r10, =0x04000000        @ the hardware's registers
        ldr     r0, =0x0403             @ a plain picture, one colour per pixel
        str     r0, [r10]
        mov     r0, #0x80               @ sound on
        strh    r0, [r10, #0x84]
        ldr     r0, =0x1177
        strh    r0, [r10, #0x80]

        mov     r9, #0x0E000000         @ the battery save: 'R', then the count
        ldrb    r0, [r9]
        cmp     r0, #'R'
        ldrbeq  r8, [r9, #1]            @ r8: presses so far
        movne   r8, #0
        mov     r7, #0                  @ r7: was A down last frame?
        mov     r6, #0                  @ r6: which line is white

frame:  ldrh    r0, [r10, #6]           @ wait for the picture to be drawn
        cmp     r0, #160
        bne     frame

        add     r0, r10, #0x100
        ldrh    r0, [r0, #0x30]         @ buttons, 0 when down. A is the first.
        mvn     r0, r0
        and     r0, r0, #1
        bic     r1, r0, r7              @ down now and not before
        mov     r7, r0
        cmp     r1, #0
        beq     draw

        add     r8, r8, #1
        mov     r0, #'R'
        strb    r0, [r9]
        strb    r8, [r9, #1]
        ldr     r0, =0xF080             @ a note
        strh    r0, [r10, #0x62]
        ldr     r0, =0x8600
        strh    r0, [r10, #0x64]

draw:   adr     r0, colours
        and     r1, r8, #3
        ldr     r1, [r0, r1, lsl #2]
        mov     r2, #0x06000000         @ the picture
        ldr     r3, =(240 * 160 / 2)
fill:   str     r1, [r2], #4
        subs    r3, r3, #1
        bne     fill

        add     r6, r6, #1
        cmp     r6, #160
        movge   r6, #0
        mov     r0, #480                @ bytes in a line
        mul     r1, r6, r0
        mov     r2, #0x06000000
        add     r2, r2, r1
        mvn     r1, #0
        mov     r3, #120
line:   str     r1, [r2], #4
        subs    r3, r3, #1
        bne     line
        b       frame

colours:
        .word   0x001F001F              @ red
        .word   0x03E003E0              @ green
        .word   0x7C007C00              @ blue
        .word   0x03FF03FF              @ yellow
.ltorg
