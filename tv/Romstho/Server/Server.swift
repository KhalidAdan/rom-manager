import Foundation

/// The ROMSTHO server, as one person signed in to it sees it. Everything the
/// TV shows or keeps comes from here, over the same requests the browser
/// makes (app/lib/saves/cloud-api.ts).
struct Server {
    let address: URL
    /// The session cookie, or nil before anyone has signed in.
    var cookie: String?
    var device = Device.thisTV

    /// It couldn't be reached. Worth trying again later.
    struct Unreachable: LocalizedError {
        var errorDescription: String? { "The server can't be reached." }
    }

    /// It said no. Asking the same thing again won't help.
    struct Refused: LocalizedError {
        let status: Int
        let reason: String
        var errorDescription: String? { status == 401 ? "You've been signed out." : reason }
    }

    /// Waits for nobody's cookies but ours, and remembers nothing.
    static let settings: URLSessionConfiguration = {
        let settings = URLSessionConfiguration.ephemeral
        settings.httpShouldSetCookies = false
        settings.httpCookieAcceptPolicy = .never
        settings.timeoutIntervalForRequest = 20
        return settings
    }()

    /// Tests put one of their own here, to pull the plug.
    static var session = URLSession(configuration: settings)

    /// An address as someone types it, "games.example.net", as one to ask. HTTPS, unless it says otherwise or is this
    /// very machine, which is where a server runs while it's being worked on.
    static func address(typed: String) -> URL? {
        let typed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty else { return nil }
        let isHere = typed.hasPrefix("localhost") || typed.hasPrefix("127.0.0.1")
        let full = typed.contains("://") ? typed : (isHere ? "http://" : "https://") + typed
        guard let url = URL(string: full), let host = url.host(), !host.isEmpty else { return nil }
        // Only where the server is, whatever page of it was copied
        var parts = URLComponents()
        parts.scheme = url.scheme
        parts.host = host
        parts.port = url.port
        return parts.url
    }

    // MARK: Asking

    private func send(_ path: String, _ prepare: (inout URLRequest) -> Void = { _ in }) async throws -> (Data, HTTPURLResponse) {
        guard let url = URL(string: path, relativeTo: address) else { throw Unreachable() }
        var request = URLRequest(url: url)
        if let cookie { request.setValue(cookie, forHTTPHeaderField: "Cookie") }
        prepare(&request)

        let answer: (Data, URLResponse)
        do {
            answer = try await Server.session.data(for: request)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw Unreachable()
        }
        guard let response = answer.1 as? HTTPURLResponse else { throw Unreachable() }
        switch response.statusCode {
        case 200 ..< 300:
            return (answer.0, response)
        case 500...:
            // What a proxy says, or a server that's starting again. It isn't there right now.
            throw Unreachable()
        default:
            struct Reason: Decodable { var error: String? }
            let reason = try? JSONDecoder().decode(Reason.self, from: answer.0).error
            throw Refused(status: response.statusCode, reason: reason ?? "The server said no (\(response.statusCode)).")
        }
    }

    private func read<Answer: Decodable>(_ answer: Data) throws -> Answer {
        do {
            return try JSONDecoder().decode(Answer.self, from: answer)
        } catch {
            // Something answered, but not a ROMSTHO that knows this app
            throw Refused(status: 0, reason: "That isn't a ROMSTHO server, or it's an older one than this app needs.")
        }
    }

    private func get<Answer: Decodable>(_ path: String) async throws -> Answer {
        try read(await send(path).0)
    }

    /// Send fields the way a web form does.
    private func post(_ path: String, _ fields: [String: String]) async throws -> (Data, HTTPURLResponse) {
        var form = URLComponents()
        form.queryItems = fields.map { URLQueryItem(name: $0, value: $1) }
        // URLComponents leaves + alone, which a form reads as a space
        let body = form.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B") ?? ""
        return try await send(path) { request in
            request.httpMethod = "POST"
            request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data(body.utf8)
        }
    }

    // MARK: Signing in

    struct Code: Decodable {
        /// What to type on a phone.
        let code: String
        /// What proves it was this TV that asked.
        let secret: String

        var shown: String { "\(code.prefix(4))-\(code.dropFirst(4))" }
    }

    func askForCode() async throws -> Code {
        try read(await post("/api/pair", ["intent": "start", "deviceName": device.name]).0)
    }

    enum Claim { case waiting, expired, approved(cookie: String) }

    /// Whether someone has said yes to the code yet. Says approved once, so the cookie has to be kept.
    func claim(_ code: Code) async throws -> Claim {
        struct Answer: Decodable { let status: String }
        let (data, response) = try await post("/api/pair", ["intent": "claim", "secret": code.secret])
        let answer: Answer = try read(data)
        switch answer.status {
        case "waiting": return .waiting
        case "approved":
            guard let cookie = response.value(forHTTPHeaderField: "Set-Cookie")?.split(separator: ";").first else { return .expired }
            return .approved(cookie: String(cookie))
        default: return .expired
        }
    }

    /// So the cookie is no use to anyone after this.
    func signOut() async throws {
        _ = try await post("/auth/logout", [:])
    }

    // MARK: The library

    /// Only games this app can play: a server may know of more consoles than it does.
    func library() async throws -> Library {
        try await get("/api/couch?plays=\(GameSystem.allCases.map(\.rawValue).joined(separator: ","))")
    }

    /// A picture, or a game's art, by the path the server gave for it.
    func file(_ path: String) async throws -> Data {
        try await send(path).0
    }

    /// The game itself. Only for whoever has it out, which starting a session sees to.
    func rom(_ game: Int) async throws -> Data {
        try await send("/api/games/\(game)/rom") { $0.timeoutInterval = 60 }.0
    }

    /// The next piece of a game that's on a disc, which is too big to come at once, and how big the whole disc is.
    func piece(of game: Int, from start: Int) async throws -> (data: Data, size: Int) {
        let (data, response) = try await send("/api/games/\(game)/rom") { request in
            request.timeoutInterval = 60
            request.setValue("bytes=\(start)-", forHTTPHeaderField: "Range")
        }
        // "bytes 0-16777215/1340080128"
        let size = response.value(forHTTPHeaderField: "Content-Range")?.split(separator: "/").last.flatMap { Int($0) }
        guard let size, !data.isEmpty else { throw Unreachable() }
        return (data, size)
    }

    // MARK: Playing

    struct Session: Decodable {
        let sessionId: String
        /// The device the game was being played on until now.
        let takenOverFrom: String?
    }

    func startSession(_ game: Int) async throws -> Session {
        try read(await post("/api/games/\(game)/session", device.fields.merging(["intent": "start"]) { $1 }).0)
    }

    struct Heartbeat: Decodable {
        let active: Bool
        /// "moved" to another device, or "revoked" by an admin.
        var reason: String?
        var deviceName: String?
    }

    func beat(_ game: Int, session: String, playing: Bool) async throws -> Heartbeat {
        try read(await post("/api/games/\(game)/session", ["intent": "beat", "sessionId": session, "playing": String(playing)]).0)
    }

    func endSession(_ game: Int, session: String) async throws {
        _ = try await post("/api/games/\(game)/session", ["intent": "end", "sessionId": session])
    }

    // MARK: Saves

    func saves(_ game: Int) async throws -> SaveManifest {
        try await get("/api/games/\(game)/saves")
    }

    func download(_ revision: Revision) async throws -> (data: Data, clock: Data?) {
        async let data = file("/api/saves/\(revision.id)")
        async let clock = revision.hasRtc ? file("/api/saves/\(revision.id)?part=rtc") : nil
        return try await (data, clock)
    }

    func upload(_ save: LocalSave) async throws -> Upload {
        var form = MultipartForm()
        let fields = [
            "kind": save.key.kind.rawValue,
            "slot": String(save.key.slot),
            "baseId": save.baseId.map(String.init) ?? "",
            "hash": save.hash,
            "core": save.core,
            "sramHash": save.sramHash ?? "",
            "writerId": save.writerId,
            "capturedAt": save.capturedAt,
        ].merging(device.fields) { $1 }
        for (name, value) in fields { form.add(name, value) }
        form.add("data", file: "data.gz", try Gzip.compress(save.data))
        if let clock = save.clock { form.add("rtc", file: "rtc", clock) }
        if let screenshot = save.screenshot { form.add("screenshot", file: "screenshot.png", screenshot) }

        let answer = try await send("/api/games/\(save.key.game)/saves") { request in
            request.httpMethod = "POST"
            request.setValue(form.contentType, forHTTPHeaderField: "Content-Type")
            request.httpBody = form.body
        }
        return try read(answer.0)
    }

    /// Put an older save, or one that went its own way, back on top.
    func restore(_ revision: Int) async throws {
        _ = try await post("/api/saves/\(revision)", device.fields.merging(["intent": "restore"]) { $1 })
    }

    /// Leave a save that went its own way in the history.
    func dismiss(_ revision: Int) async throws {
        _ = try await post("/api/saves/\(revision)", ["intent": "dismiss"])
    }
}

/// Fields and files in one request, the way a browser sends a form with files in it.
struct MultipartForm {
    private let boundary = "romstho-\(UUID().uuidString)"
    private var parts = Data()

    var contentType: String { "multipart/form-data; boundary=\(boundary)" }
    var body: Data { parts + Data("--\(boundary)--\r\n".utf8) }

    mutating func add(_ name: String, _ value: String) {
        add(heading: "name=\"\(name)\"", Data(value.utf8))
    }

    mutating func add(_ name: String, file: String, _ data: Data) {
        add(heading: "name=\"\(name)\"; filename=\"\(file)\"\r\nContent-Type: application/octet-stream", data)
    }

    private mutating func add(heading: String, _ data: Data) {
        parts += Data("--\(boundary)\r\nContent-Disposition: form-data; \(heading)\r\n\r\n".utf8)
        parts += data
        parts += Data("\r\n".utf8)
    }
}
