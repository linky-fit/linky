import Intents
import JavaScriptCore
import Security
import UserNotifications

/// Shows a Linky push as a chat app does: the sender's name over the decrypted
/// message, grouped by conversation. It fetches the wrap the push names from
/// the identity's relays and decrypts it with the app's own code, bundled as
/// `pushedNotification.js` (src/push/notificationService/entry.ts). Whatever
/// fails leaves the push service's generic copy.
final class NotificationService: UNNotificationServiceExtension {
  private let lock = NSLock()
  private var contentHandler: ((UNNotificationContent) -> Void)?
  private var fallback: UNNotificationContent?
  private var work: Task<Void, Never>?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    synchronized {
      self.contentHandler = contentHandler
      fallback = request.content
    }
    work = Task {
      let content = await PushedNotification.content(for: request.content)
      deliver(content ?? request.content)
    }
  }

  override func serviceExtensionTimeWillExpire() {
    work?.cancel()
    deliver(synchronized { fallback })
  }

  private func deliver(_ content: UNNotificationContent?) {
    let handler = synchronized {
      let handler = contentHandler
      contentHandler = nil
      return handler
    }
    if let handler, let content { handler(content) }
  }

  private func synchronized<T>(_ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }
}

private struct Decrypted: Decodable {
  let title: String
  let body: String
  let senderPubkey: String?
}

private enum PushedNotification {
  static let wrapFetchTimeout: UInt64 = 20_000_000_000

  static func content(for original: UNNotificationContent) async -> UNNotificationContent? {
    guard
      var data = original.userInfo["body"] as? [String: Any],
      data["type"] as? String == "nostr_inbox",
      let wrapId = data["outerEventId"] as? String,
      let recipientPubkey = data["recipientPubkey"] as? String,
      let group = Bundle.main.object(forInfoDictionaryKey: "LinkyAppGroup") as? String,
      let context = readContext(appGroup: group),
      let relays = context["readRelays"] as? [String],
      let nsec = readNsec(appGroup: group),
      let wrap = await RelayFetch.event(id: wrapId, relays: relays, timeout: wrapFetchTimeout),
      let decrypted = decrypt(
        input: ["nsec": nsec, "recipientPubkey": recipientPubkey, "wrap": wrap, "context": context]
      ),
      let content = original.mutableCopy() as? UNMutableNotificationContent
    else { return nil }

    content.title = decrypted.title
    content.body = decrypted.body
    guard let sender = decrypted.senderPubkey else { return content }
    content.threadIdentifier = sender
    data["senderPubkey"] = sender
    content.userInfo["body"] = data
    return await asMessage(content, from: sender, named: decrypted.title)
  }

  /// A communication notification: iOS shows the sender's avatar and name and groups by conversation.
  private static func asMessage(
    _ content: UNMutableNotificationContent,
    from sender: String,
    named name: String
  ) async -> UNNotificationContent {
    let person = INPerson(
      personHandle: INPersonHandle(value: sender, type: .unknown),
      nameComponents: nil,
      displayName: name,
      image: nil,
      contactIdentifier: nil,
      customIdentifier: sender
    )
    let intent = INSendMessageIntent(
      recipients: nil,
      outgoingMessageType: .outgoingMessageText,
      content: content.body,
      speakableGroupName: nil,
      conversationIdentifier: sender,
      serviceName: nil,
      sender: person,
      attachments: nil
    )
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .incoming
    try? await interaction.donate()
    return (try? content.updating(from: intent)) ?? content
  }

  private static func readContext(appGroup: String) -> [String: Any]? {
    guard
      let url = FileManager.default
        .containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
        .appendingPathComponent("linky.notification-context.json"),
      let json = try? Data(contentsOf: url)
    else { return nil }
    return (try? JSONSerialization.jsonObject(with: json)) as? [String: Any]
  }

  /// The item src/platform/pushNsecMirror.native.ts writes through expo-secure-store.
  private static func readNsec(appGroup: String) -> String? {
    let account = Data("linky.push_nsec".utf8)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "linky.push:no-auth",
      kSecAttrGeneric as String: account,
      kSecAttrAccount as String: account,
      kSecAttrAccessGroup as String: appGroup,
      kSecMatchLimit as String: kSecMatchLimitOne,
      kSecReturnData as String: true,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
      let value = item as? Data
    else { return nil }
    return String(data: value, encoding: .utf8)
  }

  private static func decrypt(input: [String: Any]) -> Decrypted? {
    guard
      let script = Bundle.main.url(forResource: "pushedNotification", withExtension: "js"),
      let source = try? String(contentsOf: script, encoding: .utf8),
      let json = try? JSONSerialization.data(withJSONObject: input),
      let context = JSContext()
    else { return nil }
    context.evaluateScript(source)
    guard
      let output = context.objectForKeyedSubscript("linkyNotification")?
        .call(withArguments: [String(decoding: json, as: UTF8.self)]),
      output.isString,
      let text = output.toString()
    else { return nil }
    return try? JSONDecoder().decode(Decrypted.self, from: Data(text.utf8))
  }
}

/// Asks each relay for one event by id and takes the first answer.
private enum RelayFetch {
  private enum Answer {
    case event([String: Any])
    case none
    case timedOut
  }

  static func event(id: String, relays: [String], timeout: UInt64) async -> [String: Any]? {
    guard !relays.isEmpty else { return nil }
    return await withTaskGroup(of: Answer.self) { group in
      for relay in relays {
        group.addTask { await event(id: id, from: relay).map(Answer.event) ?? .none }
      }
      group.addTask {
        try? await Task.sleep(nanoseconds: timeout)
        return .timedOut
      }
      var unanswered = relays.count
      for await answer in group {
        switch answer {
        case .event(let event):
          group.cancelAll()
          return event
        case .timedOut:
          group.cancelAll()
          return nil
        case .none:
          unanswered -= 1
          if unanswered == 0 {
            group.cancelAll()
            return nil
          }
        }
      }
      return nil
    }
  }

  private static func event(id: String, from relay: String) async -> [String: Any]? {
    guard let url = URL(string: relay), ["wss", "ws"].contains(url.scheme) else { return nil }
    let socket = URLSession.shared.webSocketTask(with: url)
    return await withTaskCancellationHandler {
      socket.resume()
      defer { socket.cancel(with: .normalClosure, reason: nil) }
      let subscription = "linky-push"
      guard
        let request = try? JSONSerialization.data(
          withJSONObject: ["REQ", subscription, ["ids": [id], "kinds": [1059]]]
        ),
        (try? await socket.send(.string(String(decoding: request, as: UTF8.self)))) != nil
      else { return nil }
      while let received = try? await socket.receive() {
        guard
          case .string(let text) = received,
          let message = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [Any],
          message.count >= 2,
          message[1] as? String == subscription
        else { continue }
        switch message[0] as? String {
        case "EVENT":
          if message.count >= 3, let event = message[2] as? [String: Any], event["id"] as? String == id {
            return event
          }
        case "EOSE", "CLOSED":
          return nil
        default:
          continue
        }
      }
      return nil
    } onCancel: {
      socket.cancel(with: .goingAway, reason: nil)
    }
  }
}
