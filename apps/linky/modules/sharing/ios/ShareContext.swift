import Foundation
import Intents
import Security
import UIKit

struct Recipient: Decodable, Identifiable {
  let id, name: String
  let pubkey, picture, participants: String?
  let members: [String]?
  var isGroup: Bool { members != nil }

  private static let avatars: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.totalCostLimit = 8 * 1024 * 1024
    return cache
  }()

  var cachedAvatar: UIImage? {
    picture.flatMap { Self.avatars.object(forKey: $0 as NSString) }
  }

  func avatar() async -> UIImage? {
    if let cachedAvatar { return cachedAvatar }
    guard let picture, let url = URL(string: picture) else { return nil }
    if picture.hasPrefix("data:image/"), let data = try? Data(contentsOf: url) {
      return thumbnail(CGImageSourceCreateWithData(data as CFData, nil), key: picture)
    }
    guard url.scheme == "https" else { return nil }
    let request = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 4)
    guard let (file, response) = try? await URLSession.shared.download(for: request) else { return nil }
    defer { try? FileManager.default.removeItem(at: file) }
    guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else { return nil }
    return thumbnail(CGImageSourceCreateWithURL(file as CFURL, nil), key: picture)
  }

  private func thumbnail(_ source: CGImageSource?, key: String) -> UIImage? {
    let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 360]
    guard let source, let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { return nil }
    let image = UIImage(cgImage: thumbnail)
    Self.avatars.setObject(image, forKey: key as NSString, cost: thumbnail.bytesPerRow * thumbnail.height)
    return image
  }

  func donate(avatar: UIImage?, message: ShareContext.RecentMessage? = nil) async throws {
    let icon = isGroup ? UIImage(systemName: "person.2.fill") : avatar
    let image = icon?.pngData().map { INImage(imageData: $0) }
    guard let current = ShareContext.read(), current.enabled,
      current.contacts.contains(where: { $0.id == id }) else { return }
    let person = INPerson(personHandle: INPersonHandle(value: id, type: .unknown),
      nameComponents: nil, displayName: name, image: image, contactIdentifier: nil, customIdentifier: id)
    let incoming = message?.incoming == true
    let intent = INSendMessageIntent(recipients: incoming ? nil : [person], outgoingMessageType: .outgoingMessageText,
      content: nil, speakableGroupName: INSpeakableString(spokenPhrase: name), conversationIdentifier: id, serviceName: nil,
      sender: incoming ? person : nil, attachments: nil)
    if let image { intent.setImage(image, forParameterNamed: \.speakableGroupName) }
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = incoming ? .incoming : .outgoing
    interaction.groupIdentifier = id
    if let message {
      interaction.identifier = "\(id):\(message.at)"
      interaction.dateInterval = DateInterval(start: Date(timeIntervalSince1970: message.at), duration: 0)
    }
    try await interaction.donate()
  }
}

struct ShareContext: Decodable {
  struct RecentMessage: Decodable {
    let id: String
    let at: TimeInterval
    let incoming: Bool
  }

  struct Labels: Decodable {
    let send, cancel, failed, search, empty, message, unsupported: String
    let title, clear, noResult, remove, conversations, contacts, edit: String?
    let groups, groupToken, groupFailed: String?
  }

  let owner: String
  let contacts: [Recipient]
  let recent: [RecentMessage]?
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
