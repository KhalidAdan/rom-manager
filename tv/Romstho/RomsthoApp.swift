import Observation
import SwiftUI

/// ROMSTHO on the Apple TV: the couch, and the games themselves, run here by
/// the same emulators as in the browser. The games, their art and everyone's
/// saves live on the ROMSTHO server (docs/how-it-works.md); the TV keeps only
/// who has signed in on it, and whatever hasn't been uploaded yet.
@main
struct RomsthoApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scene

    var body: some Scene {
        WindowGroup {
            Group {
                if let sitting = model.sitting {
                    PlayView(sitting: sitting, onClose: { Task { await model.close() } }).ignoresSafeArea().id(ObjectIdentifier(sitting))
                } else if let account = model.current {
                    CouchView(account: account).id(account.id)
                } else if model.isAdding || model.people.isEmpty {
                    SignInView()
                } else {
                    PeopleView()
                }
            }
            .environment(model)
            .background(.black)
            .preferredColorScheme(.dark)
            .onChange(of: scene) { _, scene in
                // Off to the home screen, or something came up in front: hold the game there, and upload where it is. Not
                // once it's really gone, because by then a game that draws with the graphics chip mustn't any more.
                if scene != .active { model.wentBehind() }
            }
        }
    }
}

/// What the app is showing: who's playing, everyone who can, their library,
/// and the game they're in.
@MainActor
@Observable
final class AppModel {
    private(set) var people = People.load()
    private(set) var current: Account?
    /// The shelves, and where on them you are. Kept here, so it's the same place when you come back from a game.
    var couch = Couch()
    /// Whether the shelves have come from the server yet.
    private(set) var isStocked = false
    private(set) var sitting: Sitting?
    /// Why there's no library to show.
    private(set) var problem: String?
    /// Why a game can't be started.
    var refusal: String?
    var isAdding = false

    private let saves = LocalSaves()

    /// Whoever played last, to start on their name.
    var lastPlayer: String? { UserDefaults.standard.string(forKey: "lastPlayer") }
    /// The address the last person signed in to: the next is most likely of the same household.
    var knownServer: URL? { people.last?.address }

    func signedIn(_ account: Account) {
        if let before = people.firstIndex(where: { $0.id == account.id }) {
            people[before] = account
        } else {
            people.append(account)
        }
        People.save(people)
        isAdding = false
        choose(account)
    }

    func signOut(_ person: Account) {
        people.removeAll { $0.id == person.id }
        People.save(people)
        Task { try? await person.server().signOut() }
    }

    func choose(_ person: Account) {
        couch = Couch()
        isStocked = false
        problem = nil
        current = person
        UserDefaults.standard.set(person.id, forKey: "lastPlayer")
        Task { [saves] in await SaveSync.uploadEverything(for: person, from: saves) }
    }

    func backToPeople() {
        current = nil
    }

    func reload() async {
        guard let account = current else { return }
        do {
            let library = try await account.server().library()
            guard current == account else { return }
            couch.restock(library.shelves)
            isStocked = true
            problem = nil
        } catch let refused as Server.Refused where refused.status == 401 {
            // Their sign-in ran out, or was ended in the browser: they need a new one
            signOut(account)
            current = nil
            isAdding = true
        } catch {
            if !isStocked { problem = error.localizedDescription }
        }
    }

    func play(_ game: Game) {
        guard let account = current else { return }
        guard !game.isOut else {
            refusal = "Someone else is playing \(game.title). It comes back when they're done."
            return
        }
        let sitting = Sitting(game, account: account, saves: saves)
        sitting.onLeave = { [weak self] in
            self?.sitting = nil
            UIApplication.shared.isIdleTimerDisabled = false
        }
        self.sitting = sitting
        // A TV that goes to sleep in the middle of a game is no good: a controller doesn't count as using it
        UIApplication.shared.isIdleTimerDisabled = true
        Task { await sitting.open() }
    }

    /// Put the game away, and go to the Apple TV's home screen. Opening ROMSTHO again finds the library.
    func close() async {
        await sitting?.leave()
        // There's no way to ask for this that Apple would let into its store, where this app isn't going. It does what
        // the remote's TV button does.
        UIApplication.shared.perform(Selector(("suspend")))
    }

    func wentBehind() {
        guard let sitting, sitting.phase == .playing else { return }
        var time = UIBackgroundTaskIdentifier.invalid
        time = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(time) }
        Task {
            await sitting.hold()
            UIApplication.shared.endBackgroundTask(time)
        }
    }
}
