# What a PSP wants to see at the front of a program: its name, and which of the
# PSP's own functions it uses. They go by number, and the PSP puts a way to the
# real one in each of the empty places at the end.
#
# Part of disc.iso, with disc.c.
        .set    noreorder

        .section .rodata.sceModuleInfo, "a"
        .2byte  0
        .byte   0, 1                    # an ordinary program, version 1.0
        .ascii  "romstho test"
        .fill   16, 1, 0
        .word   0, 0, 0                 # shares nothing of its own
        .word   libraries, libraries_end

        .macro  library name, functions, numbers, places
        .word   \name
        .2byte  0, 0x4000
        .byte   5, 0
        .2byte  \functions
        .word   \numbers, \places
        .endm

        .section .lib.stub, "a"
        .p2align 2
libraries:
        library display, 3, display_numbers, display_places
        library drawing, 2, drawing_numbers, drawing_places
        library buttons, 2, buttons_numbers, buttons_places
        library sound,   2, sound_numbers,   sound_places
        library files,   5, files_numbers,   files_places
libraries_end:

        .section .rodata, "a"
display: .asciz "sceDisplay"
drawing: .asciz "sceGe_user"
buttons: .asciz "sceCtrl"
sound:   .asciz "sceAudio"
files:   .asciz "IoFileMgrForUser"
        .p2align 2
display_numbers: .word 0x0E20F177, 0x289D82FE, 0x984C27E7
drawing_numbers: .word 0xAB49E76A, 0xB287BD61
buttons_numbers: .word 0x1F4011E6, 0x3A622550
sound_numbers:   .word 0x5EC81C55, 0x8C1009B2
files_numbers:   .word 0x109F50BC, 0x6A638D83, 0x42EC03AC, 0x810C4BC3, 0x06A70004

        .macro  place name
        .globl  \name
\name:  jr      $ra
        nop
        .endm

        .text
display_places:
        place   sceDisplaySetMode
        place   sceDisplaySetFrameBuf
        place   sceDisplayWaitVblankStart
drawing_places:
        place   sceGeListEnQueue
        place   sceGeDrawSync
buttons_places:
        place   sceCtrlSetSamplingMode
        place   sceCtrlPeekBufferPositive
sound_places:
        place   sceAudioChReserve
        place   sceAudioOutput
files_places:
        place   sceIoOpen
        place   sceIoRead
        place   sceIoWrite
        place   sceIoClose
        place   sceIoMkdir
