import SwiftUI

/// The library for a TV, as in the browser's couch mode (app/routes/couch.tsx):
/// shelves of covers, with the one you're on filling the screen behind them.
struct CouchView: View {
    @Environment(AppModel.self) private var model
    let account: Account
    @State private var current: Game?
    @FocusState private var focused: Spot?

    /// A game can stand on two shelves, so where the focus is takes both.
    private struct Spot: Hashable {
        let shelf: String
        let game: Int
    }

    var body: some View {
        ZStack {
            backdrop
            if let shelves = model.library?.shelves {
                if shelves.isEmpty {
                    Message(title: "No games yet", detail: "Add some in your browser, in settings.", button: "Look again") { Task { await model.reload() } }
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        header.frame(height: 400, alignment: .bottomLeading)
                        rows(shelves)
                    }
                }
            } else if let problem = model.problem {
                Message(title: "No library", detail: problem, button: "Try again") { Task { await model.reload() } }
            } else {
                ProgressView()
            }
        }
        .ignoresSafeArea()
        .task { await model.reload() }
        .onChange(of: focused) { _, spot in
            guard let spot else { return }
            current = model.library?.shelves.first { $0.title == spot.shelf }?.games.first { $0.id == spot.game }
        }
        .onExitCommand { model.backToPeople() }
        .alert("Can't start this one", isPresented: Binding(get: { model.refusal != nil }, set: { if !$0 { model.refusal = nil } })) {} message: {
            Text(model.refusal ?? "")
        }
    }

    private var backdrop: some View {
        ZStack {
            Color.black
            if let current {
                Art(path: current.background, server: account.server()).id(current.id).opacity(0.5).transition(.opacity)
            }
            LinearGradient(colors: [.black.opacity(0.3), .black.opacity(0.7), .black], startPoint: .top, endPoint: .bottom)
        }
        .animation(.easeInOut(duration: 0.4), value: current?.id)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let current {
                Text(current.about).font(.romstho(28)).foregroundStyle(Color.quiet)
                Text(current.title).font(.romstho(88, .serif)).lineLimit(2).minimumScaleFactor(0.6)
                Text(current.summary ?? " ").font(.romstho(28)).foregroundStyle(.white.opacity(0.85)).lineLimit(2)
            }
        }
        .frame(maxWidth: 1300, alignment: .leading)
        .padding(.horizontal, 80)
        .padding(.bottom, 20)
    }

    private func rows(_ shelves: [Shelf]) -> some View {
        ScrollViewReader { view in
            ScrollView(.vertical) {
                LazyVStack(alignment: .leading, spacing: 8) {
                    ForEach(shelves) { shelf in row(shelf).id(shelf.id) }
                }
                // Room for the last shelf to reach the top as well
                .padding(.bottom, 400)
            }
            .scrollIndicators(.hidden)
            .clipped()
            // Left to itself, tvOS scrolls just far enough to fit, and leaves a slice of the shelf above.
            .onChange(of: focused?.shelf) { _, shelf in
                if let shelf { withAnimation(.easeOut(duration: 0.3)) { view.scrollTo(shelf, anchor: .top) } }
            }
        }
    }

    private func row(_ shelf: Shelf) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(shelf.title).font(.romstho(34)).bold().padding(.horizontal, 80).padding(.top, 12)
            ScrollView(.horizontal) {
                LazyHStack(spacing: 44) {
                    ForEach(shelf.games) { game in
                        tile(game).focused($focused, equals: Spot(shelf: shelf.title, game: game.id))
                    }
                }
                .padding(.horizontal, 80)
                .padding(.vertical, 36)
            }
            .scrollClipDisabled()
            .focusSection()
        }
    }

    private func tile(_ game: Game) -> some View {
        Button { model.play(game) } label: {
            Art(path: game.cover, server: account.server())
                .frame(width: 228, height: 304)
                .overlay {
                    if game.cover == nil {
                        Text(game.title).font(.romstho(30, .serif)).multilineTextAlignment(.center).padding(12)
                    }
                }
                .clipped()
        }
        .buttonStyle(.card)
        .opacity(game.isOut ? 0.4 : 1)
        .accessibilityLabel(game.title)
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
