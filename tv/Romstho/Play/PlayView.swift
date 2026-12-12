import GameController
import SwiftUI

/// The game, and whatever is said over it.
struct PlayView: UIViewControllerRepresentable {
    let sitting: Sitting

    func makeUIViewController(context: Context) -> PlayController { PlayController(sitting) }
    func updateUIViewController(_ controller: PlayController, context: Context) { controller.follow() }
}

/// Decides who hears the controllers. While the game is on, only it does:
/// otherwise every press would also move tvOS's focus about. While there's a
/// menu to choose from, tvOS does.
final class PlayController: GCEventViewController {
    private let sitting: Sitting
    private var screen: Screen?
    private var words: UIHostingController<PlayWords>?
    private var watching: [NSObjectProtocol] = []

    init(_ sitting: Sitting) {
        self.sitting = sitting
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("made in code") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let words = UIHostingController(rootView: PlayWords(sitting: sitting))
        words.view.backgroundColor = .clear
        addChild(words)
        view.addSubview(words.view)
        words.didMove(toParent: self)
        self.words = words

        for name in [Notification.Name.GCControllerDidConnect, .GCControllerDidDisconnect, .GCKeyboardDidConnect, .GCKeyboardDidDisconnect] {
            watching.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.listenToRemotes()
                    self?.sitting.controllersChanged()
                }
            })
        }
        listenToRemotes()
        follow()
    }

    deinit {
        for watcher in watching { NotificationCenter.default.removeObserver(watcher) }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        screen?.frame = view.bounds
        words?.view.frame = view.bounds
    }

    /// The remote can't play a game, but its Back button opens the menu.
    private func listenToRemotes() {
        for remote in GCController.controllers() where remote.extendedGamepad == nil {
            remote.microGamepad?.buttonMenu.pressedChangedHandler = { [weak self] _, _, pressed in
                if pressed { MainActor.assumeIsolated { self?.sitting.openMenu() } }
            }
        }
    }

    /// Put the game on the screen once there is one, and hand the controllers to whoever should have them.
    func follow() {
        withObservationTracking {
            controllerUserInteractionEnabled = sitting.phase != .playing
            if let console = sitting.console, screen !== console.screen {
                screen = console.screen
                view.insertSubview(console.screen, at: 0)
                console.screen.frame = view.bounds
            }
        } onChange: { [weak self] in
            Task { @MainActor in self?.follow() }
        }
    }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if sitting.phase == .playing, presses.contains(where: { $0.type == .menu }) {
            sitting.openMenu()
        } else if sitting.phase != .playing {
            super.pressesBegan(presses, with: event)
        }
    }
}

/// Everything but the game's own picture.
private struct PlayWords: View {
    let sitting: Sitting

    var body: some View {
        ZStack {
            switch sitting.phase {
            case .loading(let message, let canSkip):
                VStack(spacing: 36) {
                    ProgressView()
                    Text(message).font(.romstho(40)).foregroundStyle(Color.quiet)
                    if canSkip { Button("Don't wait") { sitting.skipHandover() } }
                }
            case .conflict(let conflict):
                ConflictView(sitting: sitting, conflict: conflict)
            case .playing:
                EmptyView()
            case .menu:
                PauseMenu(sitting: sitting)
            case .noController:
                Message(title: "Switch on a controller", detail: "Pair one in the Apple TV's Settings, under Remotes and Devices. The remote hasn't enough buttons for these games.", button: "Back to the library", action: leave)
                    .background(.black.opacity(0.85))
            case .away(let reason):
                Message(title: "Put down here", detail: "\(reason) Everything up to this moment is saved.", button: "Back to the library", action: leave)
                    .background(.black.opacity(0.85))
            case .leaving:
                VStack(spacing: 36) {
                    ProgressView()
                    Text("Saving").font(.romstho(40)).foregroundStyle(Color.quiet)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(.black.opacity(0.85))
            case .failed(let reason):
                Message(title: "\(sitting.game.title) didn't start", detail: reason, button: "Back to the library", action: leave)
            }

            if let notice = sitting.notice, sitting.phase == .playing {
                Text(notice).font(.romstho(30)).padding(.horizontal, 32).padding(.vertical, 18)
                    .background(.black.opacity(0.8))
                    .frame(maxHeight: .infinity, alignment: .bottom).padding(.bottom, 60)
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.25), value: sitting.notice)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onExitCommand(perform: back)
    }

    private func leave() {
        Task { await sitting.leave() }
    }

    /// The remote's Back button, and a controller's.
    private var back: (() -> Void)? {
        switch sitting.phase {
        case .menu: { sitting.closeMenu() }
        case .playing: { sitting.openMenu() }
        case .leaving: nil
        default: leave
        }
    }
}

private struct PauseMenu: View {
    let sitting: Sitting
    @FocusState private var isOnResume: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 100) {
            VStack(alignment: .leading, spacing: 24) {
                Text(sitting.game.title).font(.romstho(72, .serif)).lineLimit(2).minimumScaleFactor(0.6)
                Text(sitting.trouble ?? "Saved to the cloud").font(.romstho(28)).foregroundStyle(sitting.trouble == nil ? Color.quiet : .yellow)
                    .padding(.bottom, 24)
                Button("Resume") { sitting.closeMenu() }.focused($isOnResume)
                Button("Save and quit") { Task { await sitting.leave() } }
                Button("Restart from last in-game save") { sitting.restart() }
            }
            .frame(width: 760, alignment: .leading)
            .focusSection()

            VStack(alignment: .leading, spacing: 24) {
                Text("Save states").font(.romstho(40)).bold()
                ForEach(Array(SaveKey.slots), id: \.self) { slot in
                    let saved = sitting.slots[slot]
                    HStack(spacing: 24) {
                        VStack(alignment: .leading) {
                            Text("Slot \(slot)").font(.romstho(32))
                            Text(saved?.formatted(.relative(presentation: .named)) ?? "Empty").font(.romstho(24)).foregroundStyle(Color.quiet)
                        }
                        .frame(width: 260, alignment: .leading)
                        Button("Save") { Task { await sitting.save(to: slot) } }
                        Button("Load") { Task { await sitting.load(from: slot) } }.disabled(saved == nil)
                    }
                }
            }
            .focusSection()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.black.opacity(0.85))
        .onAppear { isOnResume = true }
    }
}

private struct ConflictView: View {
    let sitting: Sitting
    let conflict: SaveSync.Conflict

    var body: some View {
        VStack(spacing: 36) {
            Text("Two saves went different ways").font(.romstho(84, .serif))
            Text("Which one do you want to carry on with? The other stays in this game's history, in your browser.").font(.romstho(34)).foregroundStyle(Color.quiet)
            HStack(spacing: 48) {
                choice(conflict.server, keepOther: false)
                choice(conflict.other, keepOther: true)
            }
        }
        .multilineTextAlignment(.center)
    }

    private func choice(_ revision: Revision, keepOther: Bool) -> some View {
        Button { Task { await sitting.settle(conflict, keepOther: keepOther) } } label: {
            VStack(spacing: 8) {
                Text(revision.deviceName).font(.romstho(36)).bold()
                Text(Date(saved: revision.capturedAt)?.formatted(date: .abbreviated, time: .shortened) ?? "").font(.romstho(28))
            }
            .frame(width: 520).padding(28)
        }
    }
}
