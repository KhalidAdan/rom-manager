import SwiftUI

/// ROMSTHO's look, as in the browser: black, its three typefaces, square
/// corners, and art behind everything.
enum Face: String {
    /// What most things are written in.
    case sans = "Instrument Sans"
    /// Games' names.
    case serif = "Instrument Serif"
    /// Codes to type.
    case mono = "Space Mono"
}

extension Font {
    static func romstho(_ size: CGFloat, _ face: Face = .sans) -> Font { .custom(face.rawValue, size: size) }
}

extension Color {
    static let quiet = Color.white.opacity(0.7)
}

struct Wordmark: View {
    var body: some View {
        Text("{ ROMSTHO }").font(.custom("SpaceMono-BoldItalic", size: 34))
    }
}

/// Art from the server, faded in once it's here.
struct Art: View {
    let path: String?
    let server: Server
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            Color.white.opacity(0.06)
            if let image {
                Image(uiImage: image).resizable().scaledToFill().transition(.opacity)
            }
        }
        .task(id: path) {
            guard let path else { return image = nil }
            let found = await ArtStore.shared.image(path, from: server)
            if !Task.isCancelled { withAnimation(.easeOut(duration: 0.3)) { image = found } }
        }
        .accessibilityHidden(true)
    }
}

/// Art already fetched. Its address changes when the picture does, so one that's here is right.
actor ArtStore {
    static let shared = ArtStore()
    private let images = NSCache<NSString, UIImage>()
    private let folder = URL.cachesDirectory.appending(path: "art")

    init() {
        images.totalCostLimit = 150 * 1024 * 1024
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    func image(_ path: String, from server: Server) async -> UIImage? {
        let name = "\(server.address.absoluteString)\(path)"
        if let image = images.object(forKey: name as NSString) { return image }
        let file = folder.appending(path: Data(name.utf8).sha256)
        var data = try? Data(contentsOf: file)
        if data == nil {
            data = try? await server.file(path)
            try? data?.write(to: file, options: .atomic)
        }
        // Drawn now and here, so the couch doesn't stutter the moment it's first shown
        guard let data, let image = await UIImage(data: data)?.byPreparingForDisplay() else { return nil }
        images.setObject(image, forKey: name as NSString, cost: Int(image.size.width * image.size.height * 4))
        return image
    }
}
