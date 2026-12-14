import OpenGLES
import QuartzCore

/// Where a game is drawn when its core draws with the graphics chip. Small
/// consoles hand over finished pixels instead (`Core.Picture`).
///
/// The core always draws on the same frame, and each finished picture is
/// copied from there onto a layer, which puts it on the TV. It never leaves the
/// graphics chip on the way. Apple would rather see Metal than OpenGL these
/// days, but OpenGL is what PPSSPP speaks here.
final class Canvas {
    /// What to put on the screen. It has the picture's own number of pixels, however large it's shown.
    let layer = CAEAGLLayer()
    /// What the core draws on, by OpenGL's number for it.
    private(set) var frame: GLuint = 0

    private let context: EAGLContext
    private let width: GLsizei, height: GLsizei
    /// The layer, as OpenGL sees it.
    private var layerFrame: GLuint = 0, layerPixels: GLuint = 0
    /// Whether the core has drawn something since the last time it was shown.
    private var isNew = false

    /// Nil on a machine that can't draw like this, which no Apple TV is.
    init?(width: Int, height: Int) {
        guard let context = EAGLContext(api: .openGLES3), EAGLContext.setCurrent(context) else { return nil }
        self.context = context
        (self.width, self.height) = (GLsizei(width), GLsizei(height))

        var colour: GLuint = 0, depth: GLuint = 0
        glGenTextures(1, &colour)
        glBindTexture(GLenum(GL_TEXTURE_2D), colour)
        glTexStorage2D(GLenum(GL_TEXTURE_2D), 1, GLenum(GL_RGBA8), self.width, self.height)
        glGenRenderbuffers(1, &depth)
        glBindRenderbuffer(GLenum(GL_RENDERBUFFER), depth)
        glRenderbufferStorage(GLenum(GL_RENDERBUFFER), GLenum(GL_DEPTH24_STENCIL8), self.width, self.height)
        glGenFramebuffers(1, &frame)
        glBindFramebuffer(GLenum(GL_FRAMEBUFFER), frame)
        glFramebufferTexture2D(GLenum(GL_FRAMEBUFFER), GLenum(GL_COLOR_ATTACHMENT0), GLenum(GL_TEXTURE_2D), colour, 0)
        glFramebufferRenderbuffer(GLenum(GL_FRAMEBUFFER), GLenum(GL_DEPTH_STENCIL_ATTACHMENT), GLenum(GL_RENDERBUFFER), depth)
        guard glCheckFramebufferStatus(GLenum(GL_FRAMEBUFFER)) == GLenum(GL_FRAMEBUFFER_COMPLETE) else { return nil }

        layer.isOpaque = true
        layer.contentsScale = 1
        layer.bounds = CGRect(x: 0, y: 0, width: width, height: height)
        glGenRenderbuffers(1, &layerPixels)
        glBindRenderbuffer(GLenum(GL_RENDERBUFFER), layerPixels)
        guard context.renderbufferStorage(Int(GL_RENDERBUFFER), from: layer) else { return nil }
        glGenFramebuffers(1, &layerFrame)
        glBindFramebuffer(GLenum(GL_FRAMEBUFFER), layerFrame)
        glFramebufferRenderbuffer(GLenum(GL_FRAMEBUFFER), GLenum(GL_COLOR_ATTACHMENT0), GLenum(GL_RENDERBUFFER), layerPixels)
        guard glCheckFramebufferStatus(GLenum(GL_FRAMEBUFFER)) == GLenum(GL_FRAMEBUFFER_COMPLETE) else { return nil }
    }

    deinit {
        if EAGLContext.current() === context { EAGLContext.setCurrent(nil) }
    }

    /// Before anything that may draw. OpenGL keeps one canvas in mind at a time.
    func use() {
        if EAGLContext.current() !== context { EAGLContext.setCurrent(context) }
    }

    /// The core has finished a picture, worth showing.
    func finished() { isNew = true }

    /// Put the newest picture on the TV, if there has been one since the last.
    func show() {
        guard isNew else { return }
        isNew = false
        use()
        glBindFramebuffer(GLenum(GL_READ_FRAMEBUFFER), frame)
        glBindFramebuffer(GLenum(GL_DRAW_FRAMEBUFFER), layerFrame)
        // Whatever the core left switched on would cut or tint the copy
        glDisable(GLenum(GL_SCISSOR_TEST))
        glColorMask(1, 1, 1, 1)
        glBlitFramebuffer(0, 0, width, height, 0, 0, width, height, GLbitfield(GL_COLOR_BUFFER_BIT), GLenum(GL_NEAREST))
        glBindRenderbuffer(GLenum(GL_RENDERBUFFER), layerPixels)
        context.presentRenderbuffer(Int(GL_RENDERBUFFER))
        glBindFramebuffer(GLenum(GL_FRAMEBUFFER), frame)
    }

    /// What's on it, as pixels like any other core's. Too slow to do for every frame.
    var picture: Core.Picture {
        use()
        let bytesPerRow = Int(width) * 4
        var upsideDown = Data(count: bytesPerRow * Int(height))
        glBindFramebuffer(GLenum(GL_READ_FRAMEBUFFER), frame)
        upsideDown.withUnsafeMutableBytes { glReadPixels(0, 0, width, height, GLenum(GL_BGRA), GLenum(GL_UNSIGNED_BYTE), $0.baseAddress) }
        // OpenGL counts from the bottom, and everyone else from the top
        var pixels = Data(capacity: upsideDown.count)
        for row in (0 ..< Int(height)).reversed() { pixels += upsideDown[row * bytesPerRow ..< (row + 1) * bytesPerRow] }
        return Core.Picture(pixels: pixels, width: Int(width), height: Int(height), bytesPerRow: bytesPerRow, colours: .rgb888)
    }
}
