import CoreVideo
import OpenGLES

/// Where a game is drawn when its core draws with the graphics chip. Small
/// consoles hand over finished pixels instead (`Core.Picture`).
///
/// The core always draws on the same frame. Each finished picture is copied
/// onto one of a few sheets, which tvOS can show as they are, without the
/// picture ever leaving the graphics chip. Apple would rather see Metal than
/// OpenGL these days, but OpenGL is what PPSSPP speaks here.
final class Canvas {
    private struct Sheet {
        /// The picture, as tvOS shows it.
        let surface: IOSurfaceRef
        /// The same, as OpenGL draws on it. The simulator can't share one with the other, so there it's a picture of its
        /// own, and has to be copied across.
        let shared: CVOpenGLESTexture?
        let frame: GLuint
    }

    /// One on the TV, one on its way there, one to copy onto, and one to spare.
    private static let sheetCount = 4

    private let context: EAGLContext
    private let width: Int, height: Int
    private var cache: CVOpenGLESTextureCache?
    private var sheets: [Sheet] = []
    private var last = 0

    /// What the core draws on, by OpenGL's number for it.
    private(set) var frame: GLuint = 0

    /// Nil on a machine that can't draw like this, which no Apple TV is.
    init?(width: Int, height: Int) {
        guard let context = EAGLContext(api: .openGLES3), EAGLContext.setCurrent(context) else { return nil }
        self.context = context
        (self.width, self.height) = (width, height)

        var depth: GLuint = 0
        glGenRenderbuffers(1, &depth)
        glBindRenderbuffer(GLenum(GL_RENDERBUFFER), depth)
        glRenderbufferStorage(GLenum(GL_RENDERBUFFER), GLenum(GL_DEPTH24_STENCIL8), GLsizei(width), GLsizei(height))
        guard let frame = makeFrame(on: makeTexture(), depth: depth) else { return nil }
        self.frame = frame

        CVOpenGLESTextureCacheCreate(nil, nil, context, nil, &cache)
        for _ in 0 ..< Canvas.sheetCount {
            guard let sheet = makeSheet() else { return nil }
            sheets.append(sheet)
        }
    }

    private func makeTexture() -> GLuint {
        var texture: GLuint = 0
        glGenTextures(1, &texture)
        glBindTexture(GLenum(GL_TEXTURE_2D), texture)
        glTexStorage2D(GLenum(GL_TEXTURE_2D), 1, GLenum(GL_RGBA8), GLsizei(width), GLsizei(height))
        return texture
    }

    private func makeFrame(on texture: GLuint, depth: GLuint? = nil) -> GLuint? {
        var frame: GLuint = 0
        glGenFramebuffers(1, &frame)
        glBindFramebuffer(GLenum(GL_FRAMEBUFFER), frame)
        glFramebufferTexture2D(GLenum(GL_FRAMEBUFFER), GLenum(GL_COLOR_ATTACHMENT0), GLenum(GL_TEXTURE_2D), texture, 0)
        if let depth { glFramebufferRenderbuffer(GLenum(GL_FRAMEBUFFER), GLenum(GL_DEPTH_STENCIL_ATTACHMENT), GLenum(GL_RENDERBUFFER), depth) }
        return glCheckFramebufferStatus(GLenum(GL_FRAMEBUFFER)) == GLenum(GL_FRAMEBUFFER_COMPLETE) ? frame : nil
    }

    private func makeSheet() -> Sheet? {
        // Memory that the graphics chip can draw on, and tvOS can show
        let kind = [kCVPixelBufferIOSurfacePropertiesKey: [:], kCVPixelBufferOpenGLESCompatibilityKey: true] as CFDictionary
        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, kind, &buffer)
        guard let buffer, let cache, let surface = CVPixelBufferGetIOSurface(buffer)?.takeUnretainedValue() else { return nil }
        var shared: CVOpenGLESTexture?
        CVOpenGLESTextureCacheCreateTextureFromImage(
            nil, cache, buffer, nil, GLenum(GL_TEXTURE_2D), GL_RGBA, GLsizei(width), GLsizei(height),
            GLenum(GL_BGRA), GLenum(GL_UNSIGNED_BYTE), 0, &shared
        )
        let texture = shared.map(CVOpenGLESTextureGetName) ?? makeTexture()
        guard let frame = makeFrame(on: texture) else { return nil }
        return Sheet(surface: surface, shared: shared, frame: frame)
    }

    deinit {
        if EAGLContext.current() === context { EAGLContext.setCurrent(nil) }
    }

    /// Before anything that may draw. OpenGL keeps one canvas in mind at a time.
    func use() {
        if EAGLContext.current() !== context { EAGLContext.setCurrent(context) }
    }

    /// The picture the core just finished, on a sheet of its own.
    func finished() -> IOSurfaceRef {
        last = freeSheet()
        let sheet = sheets[last]
        glBindFramebuffer(GLenum(GL_READ_FRAMEBUFFER), frame)
        glBindFramebuffer(GLenum(GL_DRAW_FRAMEBUFFER), sheet.frame)
        // Whatever the core left switched on would cut or tint the copy
        glDisable(GLenum(GL_SCISSOR_TEST))
        glColorMask(1, 1, 1, 1)
        // OpenGL counts from the bottom and everyone else from the top, so it's turned over on the way
        let width = GLint(width), height = GLint(height)
        glBlitFramebuffer(0, 0, width, height, 0, height, width, 0, GLbitfield(GL_COLOR_BUFFER_BIT), GLenum(GL_NEAREST))
        if sheet.shared == nil { copyAcross(sheet) }
        glBindFramebuffer(GLenum(GL_FRAMEBUFFER), frame)
        glFlush()
        return sheet.surface
    }

    private func copyAcross(_ sheet: Sheet) {
        IOSurfaceLock(sheet.surface, [], nil)
        defer { IOSurfaceUnlock(sheet.surface, [], nil) }
        glBindFramebuffer(GLenum(GL_READ_FRAMEBUFFER), sheet.frame)
        glPixelStorei(GLenum(GL_PACK_ROW_LENGTH), GLint(IOSurfaceGetBytesPerRow(sheet.surface) / 4))
        glReadPixels(0, 0, GLsizei(width), GLsizei(height), GLenum(GL_BGRA), GLenum(GL_UNSIGNED_BYTE), IOSurfaceGetBaseAddress(sheet.surface))
        glPixelStorei(GLenum(GL_PACK_ROW_LENGTH), 0)
    }

    /// One that isn't on the TV, nor was just sent there.
    private func freeSheet() -> Int {
        let next = (1 ..< sheets.count).map { (last + $0) % sheets.count }
        return next.first { !IOSurfaceIsInUse(sheets[$0].surface) } ?? next[0]
    }
}
