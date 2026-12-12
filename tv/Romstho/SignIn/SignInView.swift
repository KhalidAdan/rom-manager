import CoreImage.CIFilterBuiltins
import SwiftUI

/// Signing in on the TV: the server's address, once, and then a code. Someone
/// scans the picture with their phone, where they're signed in already or can
/// be in a moment, says yes, and the TV finds itself signed in.
struct SignInView: View {
    @Environment(AppModel.self) private var model
    @State private var typed = ""
    @State private var server: Server?
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 36) {
            Wordmark()
            if let server {
                CodeView(server: server) { model.signedIn($0) }
                Button("Use another server") {
                    self.server = nil
                }
            } else {
                Text("Where's your ROMSTHO?").font(.romstho(72, .serif))
                Text("Type its address, as it is in your browser.").font(.romstho(32)).foregroundStyle(Color.quiet)
                TextField("Server address", text: $typed)
                    .keyboardType(.URL)
                    .textContentType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .onSubmit(next)
                Button("Next", action: next).disabled(typed.isEmpty)
                Text(problem ?? " ").font(.romstho(28)).foregroundStyle(.yellow)
            }
        }
        .frame(width: 1000, alignment: .leading)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear {
            if let known = model.knownServer { server = Server(address: known) }
        }
        .onExitCommand(perform: model.people.isEmpty ? nil : { model.isAdding = false })
    }

    private func next() {
        guard let address = Server.address(typed: typed) else {
            problem = "That doesn't look like an address."
            return
        }
        problem = nil
        server = Server(address: address)
    }
}

/// A code, and a picture of the address it goes in at. A code lasts ten
/// minutes; when one runs out, another takes its place.
private struct CodeView: View {
    let server: Server
    let signedIn: (Account) -> Void
    @State private var code: Server.Code?
    @State private var problem: String?

    var body: some View {
        HStack(spacing: 64) {
            if let code, let picture = CodeView.picture(of: "\(link)?code=\(code.code)") {
                Image(uiImage: picture).interpolation(.none).resizable()
                    .frame(width: 320, height: 320)
                    .padding(24)
                    .background(.white)
                    .accessibilityLabel("A picture of the address, to scan with a phone")
            }
            VStack(alignment: .leading, spacing: 24) {
                Text("Sign in on your phone").font(.romstho(72, .serif))
                if let code {
                    Text("Scan the picture, or open \(shownLink) and type:").font(.romstho(32)).foregroundStyle(Color.quiet)
                    Text(code.shown).font(.romstho(84, .mono))
                        .accessibilityLabel(code.code.map(String.init).joined(separator: " "))
                } else {
                    Text(problem ?? "Getting a code…").font(.romstho(32)).foregroundStyle(Color.quiet)
                }
            }
        }
        .frame(minHeight: 368)
        .task { await wait() }
    }

    private var link: String { "\(server.address.absoluteString)/link" }
    private var shownLink: String { link.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "") }

    /// Ask every few seconds whether someone has said yes, until they have or this leaves the screen.
    private func wait() async {
        while !Task.isCancelled {
            do {
                let code = try await server.askForCode()
                self.code = code
                problem = nil
                asking: while true {
                    try await Task.sleep(for: .seconds(2))
                    switch try await server.claim(code) {
                    case .waiting: continue
                    case .expired: break asking
                    case .approved(let cookie):
                        let player = try await Server(address: server.address, cookie: cookie).library().player
                        signedIn(Account(address: server.address, player: player.id, name: player.name, cookie: cookie))
                        return
                    }
                }
            } catch is CancellationError {
                return
            } catch {
                code = nil
                problem = error.localizedDescription
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    /// A QR code, or nil when one can't be drawn.
    private static func picture(of text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        // Drawn large, so it's sharp squares on the screen rather than a small picture stretched
        guard let large = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 12, y: 12)),
              let drawn = CIContext().createCGImage(large, from: large.extent) else { return nil }
        return UIImage(cgImage: drawn)
    }
}
