import Accelerate
import Metal
import UIKit

/// The game's picture, as large as the TV allows at its own shape, with its
/// pixels left square-edged. Only one drawn by the graphics chip is smoothed:
/// it has too many for anyone to have placed them by hand.
final class Screen: UIView {
    private let picture = CALayer()
    private let aspect: Double
    /// A black dot in the corner, where there's never any game. tvOS doesn't say when it showed an ordinary picture, but
    /// it does of one that Metal drew, so this one goes off together with each of the game's.
    private let dot = CAMetalLayer()
    private let dots = MTLCreateSystemDefaultDevice()?.makeCommandQueue()

    init(aspect: Double) {
        self.aspect = aspect
        super.init(frame: .zero)
        backgroundColor = .black
        picture.magnificationFilter = .nearest
        picture.isOpaque = true
        // Each frame replaces the last at once, with no fade between them
        picture.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull()]
        layer.addSublayer(picture)
        dot.device = dots?.device
        dot.isOpaque = true
        dot.presentsWithTransaction = true
        dot.drawableSize = CGSize(width: 2, height: 2)
        dot.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
        layer.addSublayer(dot)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("made in code") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let width = min(bounds.width, bounds.height * aspect)
        let height = width / aspect
        picture.frame = CGRect(x: (bounds.width - width) / 2, y: (bounds.height - height) / 2, width: width, height: height)
    }

    func show(_ new: Core.Picture) {
        switch new.paint {
        case .pixels:
            picture.contents = Screen.image(of: new)
        case .surface(let surface):
            picture.magnificationFilter = .linear
            picture.contents = surface
        }
    }

    /// And say when it was on the TV, by the system's clock.
    func show(_ new: Core.Picture, whenShown: @escaping (CFTimeInterval) -> Void) {
        show(new)
        // The simulator has no TV to ask
        #if !targetEnvironment(simulator)
        guard let drawable = dot.nextDrawable(), let commands = dots?.makeCommandBuffer() else { return }
        let black = MTLRenderPassDescriptor()
        black.colorAttachments[0].texture = drawable.texture
        black.colorAttachments[0].loadAction = .clear
        commands.makeRenderCommandEncoder(descriptor: black)?.endEncoding()
        drawable.addPresentedHandler { dot in
            let time = dot.presentedTime
            // Never shown at all is 0
            if time > 0 { DispatchQueue.main.async { whenShown(time) } }
        }
        commands.commit()
        commands.waitUntilScheduled()
        drawable.present()
        #endif
    }

    static func image(of picture: Core.Picture) -> CGImage? {
        switch picture.paint {
        case .pixels(let pixels, let bytesPerRow, let colours):
            return pixels.withUnsafeBytes { image(of: $0.baseAddress, colours, width: picture.width, height: picture.height, bytesPerRow: bytesPerRow) }
        case .surface(let surface):
            // Waits for the graphics chip to be done with it
            IOSurfaceLock(surface, .readOnly, nil)
            defer { IOSurfaceUnlock(surface, .readOnly, nil) }
            return image(of: IOSurfaceGetBaseAddress(surface), .rgb888, width: picture.width, height: picture.height, bytesPerRow: IOSurfaceGetBytesPerRow(surface))
        }
    }

    private static func image(of pixels: UnsafeRawPointer?, _ colours: Core.Picture.Colours, width: Int, height: Int, bytesPerRow: Int) -> CGImage? {
        // Cores draw in whichever way suits them. Everything becomes the one kind of pixel Apple's own drawing likes.
        var made = Data(count: width * height * 4)
        let worked = made.withUnsafeMutableBytes { to in
            var source = vImage_Buffer(data: UnsafeMutableRawPointer(mutating: pixels), height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: bytesPerRow)
            var target = vImage_Buffer(data: to.baseAddress, height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: width * 4)
            return switch colours {
            case .rgb565: vImageConvert_RGB565toBGRA8888(255, &source, &target, 0)
            case .rgb555: vImageConvert_ARGB1555toARGB8888(&source, &target, 0) == kvImageNoError ? vImagePermuteChannels_ARGB8888(&target, &target, [3, 2, 1, 0], 0) : kvImageInternalError
            case .rgb888: vImageCopyBuffer(&source, &target, 4, 0)
            }
        }
        guard worked == kvImageNoError, let provider = CGDataProvider(data: made as CFData) else { return nil }
        return CGImage(
            width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: [.byteOrder32Little, CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue)],
            provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent
        )
    }
}
