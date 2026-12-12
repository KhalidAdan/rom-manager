import Accelerate
import UIKit

/// The game's picture, as large as the TV allows at its own shape, with its
/// pixels left square-edged.
final class Screen: UIView {
    private let picture = CALayer()
    private let aspect: Double

    init(aspect: Double) {
        self.aspect = aspect
        super.init(frame: .zero)
        backgroundColor = .black
        picture.magnificationFilter = .nearest
        picture.isOpaque = true
        // Each frame replaces the last at once, with no fade between them
        picture.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull()]
        layer.addSublayer(picture)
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
        picture.contents = Screen.image(of: new)
    }

    static func image(of picture: Core.Picture) -> CGImage? {
        let width = picture.width, height = picture.height
        // Cores draw in whichever way suits them. Everything becomes the one kind of pixel Apple's own drawing likes.
        var made = Data(count: width * height * 4)
        let worked = picture.pixels.withUnsafeBytes { from in
            made.withUnsafeMutableBytes { to in
                var source = vImage_Buffer(data: UnsafeMutableRawPointer(mutating: from.baseAddress), height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: picture.bytesPerRow)
                var target = vImage_Buffer(data: to.baseAddress, height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: width * 4)
                return switch picture.colours {
                case .rgb565: vImageConvert_RGB565toBGRA8888(255, &source, &target, 0)
                case .rgb555: vImageConvert_ARGB1555toARGB8888(&source, &target, 0) == kvImageNoError ? vImagePermuteChannels_ARGB8888(&target, &target, [3, 2, 1, 0], 0) : kvImageInternalError
                case .rgb888: vImageCopyBuffer(&source, &target, 4, 0)
                }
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
