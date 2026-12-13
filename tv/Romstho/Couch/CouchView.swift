import SwiftUI

/// The library for a TV, as in the browser's couch mode (app/routes/couch.tsx):
/// shelves of covers, with the one you're on filling the screen behind them.
///
/// The cover you're on is always in the same spot on the screen, and the
/// shelves move past it. `Couch` decides which one that is.
struct CouchView: View {
    @Environment(AppModel.self) private var model
    let account: Account
    /// The game whose picture is behind everything. It follows once you stop, so running along a shelf doesn't flicker.
    @State private var backdrop: Game?

    var body: some View {
        ZStack {
            picture
            if let game = model.couch.game {
                VStack(alignment: .leading, spacing: 0) {
                    about(game).frame(height: 400, alignment: .bottomLeading)
                    shelves
                }
                hints
                StepCatcher(
                    label: game.title, place: "\(model.couch.shelf)/\(model.couch.place(on: model.couch.shelves[model.couch.shelf]))",
                    onStep: { step in withAnimation(.snappy(duration: 0.22)) { model.couch.move(step) } },
                    onSelect: { model.play(game) }
                )
            } else if model.isStocked {
                Message(title: "No games yet", detail: "Add some in your browser, in settings.", button: "Look again") { Task { await model.reload() } }
            } else if let problem = model.problem {
                Message(title: "No library", detail: problem, button: "Try again") { Task { await model.reload() } }
            } else {
                ProgressView()
            }
        }
        .ignoresSafeArea()
        .task { await model.reload() }
        .task(id: model.couch.game?.id) {
            if backdrop != nil { try? await Task.sleep(for: .milliseconds(250)) }
            if !Task.isCancelled { withAnimation(.easeInOut(duration: 0.4)) { backdrop = model.couch.game } }
        }
        .onExitCommand { model.backToPeople() }
        .alert("Can't start this one", isPresented: Binding(get: { model.refusal != nil }, set: { if !$0 { model.refusal = nil } })) {} message: {
            Text(model.refusal ?? "")
        }
    }

    private var picture: some View {
        // Laid over black rather than beside it, so a picture of another shape can't make the screen wider
        Color.black
            .overlay {
                if let backdrop {
                    Art(path: backdrop.background, server: account.server()).id(backdrop.id).opacity(0.5).transition(.opacity)
                }
            }
            .clipped()
            .overlay {
                LinearGradient(colors: [.black.opacity(0.3), .black.opacity(0.7), .black], startPoint: .top, endPoint: .bottom)
            }
    }

    private func about(_ game: Game) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(game.about).font(.romstho(28)).foregroundStyle(Color.quiet)
            Text(game.title).font(.romstho(88, .serif)).lineLimit(2).minimumScaleFactor(0.6)
            // Two lines' room even for one, so the title stays where it is
            Text(game.summary ?? "").font(.romstho(28)).foregroundStyle(.white.opacity(0.85)).lineLimit(2, reservesSpace: true)
        }
        .frame(maxWidth: 1300, alignment: .leading)
        .padding(.horizontal, Shelving.edge)
        .padding(.bottom, 20)
        .transaction { $0.animation = nil }
        .accessibilityHidden(true)
    }

    private var shelves: some View {
        // Hung in a window the size of what's left of the screen, however many there are
        Color.clear
            .overlay(alignment: .topLeading) {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(model.couch.shelves.enumerated()), id: \.element.id) { number, shelf in
                        ShelfRow(shelf: shelf, place: model.couch.place(on: shelf), isCurrent: number == model.couch.shelf, server: account.server())
                            .frame(height: Shelving.height, alignment: .top)
                            // Those above have gone up behind the title
                            .opacity(number < model.couch.shelf ? 0 : 1)
                    }
                }
                .offset(y: -CGFloat(model.couch.shelf) * Shelving.height)
            }
            .clipped()
            .accessibilityHidden(true)
    }

    private var hints: some View {
        HStack(spacing: 48) {
            Hint(button: "A", does: "Play")
            Hint(button: "B", does: "Who's playing?")
        }
        .padding(.horizontal, Shelving.edge)
        .padding(.vertical, 24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.black.opacity(0.8))
        .frame(maxHeight: .infinity, alignment: .bottom)
        .accessibilityHidden(true)
    }
}

/// The shelves' measurements.
private enum Shelving {
    static let edge: CGFloat = 80
    static let cover = CGSize(width: 228, height: 304)
    static let gap: CGFloat = 44
    static let height: CGFloat = 446
    /// How many covers are there to be seen, and how many more are kept ready on either side.
    static let seen = 7, ready = 4
}

/// One shelf: its name, and its covers side by side with the one you're on, or were on, at the left.
private struct ShelfRow: View {
    let shelf: Shelf
    let place: Int
    let isCurrent: Bool
    let server: Server

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 20) {
                Text(shelf.title).font(.romstho(34)).bold()
                if isCurrent { Text("\(place + 1) of \(shelf.games.count)").font(.romstho(26)).foregroundStyle(Color.quiet) }
            }
            .padding(.top, 12)
            .frame(height: 60, alignment: .topLeading)

            ZStack(alignment: .topLeading) {
                ForEach(nearby, id: \.self) { number in
                    cover(shelf.games[number], isCurrent: isCurrent && number == place)
                        .offset(x: CGFloat(number - place) * (Shelving.cover.width + Shelving.gap))
                }
            }
            .padding(.top, 30)
        }
        .padding(.leading, Shelving.edge)
        .opacity(isCurrent ? 1 : 0.6)
    }

    private var nearby: Range<Int> {
        max(place - Shelving.ready, 0) ..< min(place + Shelving.seen + Shelving.ready, shelf.games.count)
    }

    private func cover(_ game: Game, isCurrent: Bool) -> some View {
        Art(path: game.cover, server: server)
            .frame(width: Shelving.cover.width, height: Shelving.cover.height)
            .overlay {
                if game.cover == nil {
                    Text(game.title).font(.romstho(30, .serif)).multilineTextAlignment(.center).padding(12)
                }
            }
            .clipShape(.rect(cornerRadius: 12))
            .opacity(game.isOut ? 0.4 : 1)
            .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(.white, lineWidth: isCurrent ? 5 : 0) }
            .scaleEffect(isCurrent ? 1.1 : 1)
            .shadow(color: .black.opacity(isCurrent ? 0.6 : 0), radius: 24, y: 12)
            .zIndex(isCurrent ? 1 : 0)
    }
}

/// What a button does here, as along the foot of the browser's couch mode.
struct Hint: View {
    let button: String
    let does: String

    var body: some View {
        HStack(spacing: 14) {
            Text(button).font(.romstho(24)).bold().padding(.horizontal, 16).padding(.vertical, 4).overlay(Capsule().strokeBorder(.white.opacity(0.6), lineWidth: 2))
            Text(does).font(.romstho(28))
        }
        .foregroundStyle(.white.opacity(0.85))
    }
}

private extension Game {
    /// "GBA, 3 h played"
    var about: String {
        var parts = [system.rawValue]
        if minutesPlayed > 0 { parts.append(minutesPlayed < 60 ? "\(minutesPlayed) min played" : "\(Int((Double(minutesPlayed) / 60).rounded())) h played") }
        return parts.joined(separator: ", ") + (isOut ? ". Someone else is playing this" : "")
    }
}

/// A screen with one thing to say and one thing to do.
struct Message: View {
    let title: String
    var detail: String?
    let button: String
    let action: () -> Void

    var body: some View {
        VStack(spacing: 28) {
            Text(title).font(.romstho(84, .serif)).multilineTextAlignment(.center)
            if let detail { Text(detail).font(.romstho(34)).foregroundStyle(Color.quiet).multilineTextAlignment(.center).frame(maxWidth: 1100) }
            Button(button, action: action).padding(.top, 24)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
