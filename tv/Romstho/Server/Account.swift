import Foundation
import Security
import UIKit

/// Someone signed in on this TV. Their games and saves are their own, from
/// their own sign-in.
struct Account: Codable, Equatable, Identifiable {
    var address: URL
    var player: Int
    var name: String
    var cookie: String

    var id: String { "\(address.absoluteString)#\(player)" }
    func server(on device: Device = .thisTV) -> Server { Server(address: address, cookie: cookie, device: device) }
}

/// Everyone signed in on this TV, in the order they first signed in.
///
/// Kept in the Keychain. tvOS may clear an app's files whenever it likes, but
/// not its Keychain, so nobody has to sign in again.
enum People {
    private static let entry: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "romstho.people"]

    static func load() -> [Account] {
        var found: CFTypeRef?
        let query = entry.merging([kSecReturnData: true]) { $1 }
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return [] }
        return (try? JSONDecoder().decode([Account].self, from: data)) ?? []
    }

    static func save(_ people: [Account]) {
        SecItemDelete(entry as CFDictionary)
        guard !people.isEmpty, let data = try? JSONEncoder().encode(people) else { return }
        let filled = entry.merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlock]) { $1 }
        SecItemAdd(filled as CFDictionary, nil)
    }
}

/// What a save was made on, so it can say where it came from.
struct Device: Equatable {
    var id: String
    var name: String

    static let thisTV: Device = {
        let defaults = UserDefaults.standard
        let id = defaults.string(forKey: "device") ?? UUID().uuidString.lowercased()
        defaults.set(id, forKey: "device")
        return Device(id: id, name: String(UIDevice.current.name.prefix(64)))
    }()

    var fields: [String: String] { ["deviceId": id, "deviceName": name] }
}
