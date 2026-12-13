import SwiftUI

/// The menu over a game, opened by holding Start: everything there is to do
/// with a game besides playing it, and the ways out.
///
/// One column of buttons, so up and down are the only ways to go. B goes back:
/// from the slots to the menu, and from the menu to the game.
struct PauseMenu: View {
    let sitting: Sitting
    /// Out of the game and out of the app, to the Apple TV's home screen.
    let onClose: () -> Void

    private enum Page: Hashable { case menu, saving, loading }
    private enum Item: Hashable { case resume, saving, loading, restart, quit, close, slot(Int) }

    @State private var page = Page.menu
    @FocusState private var focused: Item?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(sitting.game.title).font(.romstho(64, .serif)).lineLimit(1).minimumScaleFactor(0.5)
            Text(about).font(.romstho(28)).foregroundStyle(sitting.trouble == nil ? Color.quiet : .yellow).lineLimit(2)
                .padding(.bottom, 30)
            switch page {
            case .menu: menu
            case .saving, .loading: slots
            }
        }
        .frame(width: 900, alignment: .leading)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay(alignment: .bottomLeading) {
            HStack(spacing: 48) {
                Hint(button: "A", does: "Choose")
                Hint(button: "B", does: page == .menu ? "Back to the game" : "Back")
            }
            .padding(.horizontal, 80).padding(.bottom, 60)
            .accessibilityHidden(true)
        }
        .background(.black.opacity(0.85))
        .buttonStyle(MenuButton())
        .onAppear { focused = .resume }
        .onExitCommand { page == .menu ? sitting.closeMenu() : turn(to: .menu) }
    }

    private var about: String {
        switch page {
        case .menu: sitting.trouble ?? "Saved to the cloud"
        case .saving: "Save this moment to a slot"
        case .loading: "Go back to a moment you saved"
        }
    }

    @ViewBuilder private var menu: some View {
        Button("Resume") { sitting.closeMenu() }.focused($focused, equals: .resume)
        Button("Save to a slot") { turn(to: .saving) }.focused($focused, equals: .saving)
        Button("Load from a slot") { turn(to: .loading) }.focused($focused, equals: .loading).disabled(sitting.slots.isEmpty)
        Button("Restart from last in-game save") { sitting.restart() }.focused($focused, equals: .restart)
        Button("Save and quit to the library") { Task { await sitting.leave() } }.focused($focused, equals: .quit)
        Button("Save and close ROMSTHO", action: onClose).focused($focused, equals: .close)
    }

    private var slots: some View {
        ForEach(Array(SaveKey.slots), id: \.self) { slot in
            let saved = sitting.slots[slot]
            Button { Task { await page == .saving ? sitting.save(to: slot) : sitting.load(from: slot) } } label: {
                HStack {
                    Text("Slot \(slot)")
                    Spacer()
                    Text(saved?.formatted(.relative(presentation: .named)) ?? "Empty").opacity(0.7)
                }
            }
            .disabled(page == .loading && saved == nil)
            .focused($focused, equals: .slot(slot))
        }
    }

    /// To the slots and back, landing on the first slot there's something to do with, or on what brought you there.
    private func turn(to next: Page) {
        let from = page
        page = next
        let target: Item = switch next {
        case .menu: from == .saving ? .saving : .loading
        case .saving: .slot(SaveKey.slots.lowerBound)
        case .loading: .slot(SaveKey.slots.first { sitting.slots[$0] != nil } ?? SaveKey.slots.lowerBound)
        }
        // After the new buttons are there to be focused on
        Task { focused = target }
    }
}

/// A line of the menu, as wide as the others, so moving up or down always has one to go to.
struct MenuButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { Line(configuration: configuration) }

    private struct Line: View {
        let configuration: Configuration
        @Environment(\.isFocused) private var isFocused
        @Environment(\.isEnabled) private var isEnabled

        var body: some View {
            configuration.label
                .font(.romstho(34))
                .foregroundStyle(isFocused ? .black : .white.opacity(isEnabled ? 1 : 0.35))
                .padding(.horizontal, 32)
                .frame(maxWidth: .infinity, minHeight: 76, alignment: .leading)
                .background(isFocused ? .white : .white.opacity(0.1), in: .rect(cornerRadius: 12))
                .opacity(configuration.isPressed ? 0.7 : 1)
        }
    }
}
