import Foundation
import Intents
import Security

struct Recipient: Decodable, Identifiable {
  let id, pubkey, name, detail: String

  func donate() {
    let person = INPerson(personHandle: INPersonHandle(value: id, type: .unknown),
      nameComponents: nil, displayName: name, image: nil, contactIdentifier: nil, customIdentifier: id)
    let intent = INSendMessageIntent(recipients: [person], outgoingMessageType: .outgoingMessageText,
      content: nil, speakableGroupName: nil, conversationIdentifier: id, serviceName: nil,
      sender: nil, attachments: nil)
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .outgoing
    interaction.groupIdentifier = id
    interaction.donate(completion: nil)
  }
}

struct ShareContext: Decodable {
  struct Labels: Decodable {
    let send, cancel, failed, search, empty, message, change, unsupported: String
  }

  let owner: String
  let contacts: [Recipient]
  let enabled: Bool
  let labels: Labels

  static var group: String {
    Bundle.main.object(forInfoDictionaryKey: "LinkyAppGroup") as? String ?? "group." + (Bundle.main.bundleIdentifier ?? "")
  }

  static var file: URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
      .appendingPathComponent("linky.share.json")
  }

  static var sent: URL? { file?.deletingLastPathComponent().appendingPathComponent("linky.sent", isDirectory: true) }

  static func read() -> ShareContext? {
    guard let file, let data = try? Data(contentsOf: file) else { return nil }
    return try? JSONDecoder().decode(Self.self, from: data)
  }

  /// The app mirrors the active identity in the shared Keychain after sign-in.
  static func readNsec() -> String? {
    let account = Data("linky.push_nsec".utf8)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "linky.push:no-auth",
      kSecAttrGeneric as String: account,
      kSecAttrAccount as String: account,
      kSecAttrAccessGroup as String: group,
      kSecMatchLimit as String: kSecMatchLimitOne,
      kSecReturnData as String: true,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
      let value = item as? Data
    else { return nil }
    return String(data: value, encoding: .utf8)
  }
}
