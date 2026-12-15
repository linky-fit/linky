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
  let unreadPeer: String?
}

/// The running app replaces this snapshot from its read cursors when it returns.
private struct UnreadBadge: Codable {
  let recipientPubkey: String
  var peers: Set<String>
  let groups: Int
  let payments: Int?

  private static let lock = NSLock()

  static func add(_ peer: String, for recipient: String, appGroup: String) -> NSNumber? {
    lock.lock()
    defer { lock.unlock() }
    guard
      let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
        .appendingPathComponent("linky.unread-badge.json"),
      let data = try? Data(contentsOf: url),
      var badge = try? JSONDecoder().decode(Self.self, from: data),
      badge.recipientPubkey == recipient
    else { return nil }

    if badge.peers.insert(peer).inserted {
      try? JSONEncoder().encode(badge).write(to: url, options: .atomic)
    }
    return NSNumber(value: badge.groups + badge.peers.count + (badge.payments ?? 0))
  }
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
      let nsec = ShareContext.readNsec(),
      let wrap = await RelayFetch.event(id: wrapId, relays: relays, timeout: wrapFetchTimeout),
      let decrypted = decrypt(
        input: ["nsec": nsec, "recipientPubkey": recipientPubkey, "wrap": wrap, "context": context]
      ),
      let content = original.mutableCopy() as? UNMutableNotificationContent
    else { return nil }

    content.title = decrypted.title
    content.body = decrypted.body
    guard let sender = decrypted.senderPubkey else { return content }
    if let peer = decrypted.unreadPeer {
      content.badge = UnreadBadge.add(peer, for: recipientPubkey, appGroup: group)
    }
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
    let sharing = ShareContext.read()
    let target = sharing?.enabled == true ? sharing?.contacts.first { $0.pubkey == sender }?.id : nil
    let identifier = target ?? sender
    let person = INPerson(
      personHandle: INPersonHandle(value: identifier, type: .unknown),
      nameComponents: nil,
      displayName: name,
      image: nil,
      contactIdentifier: nil,
      customIdentifier: identifier
    )
    let intent = INSendMessageIntent(
      recipients: nil,
      outgoingMessageType: .outgoingMessageText,
      content: nil,
      speakableGroupName: nil,
      conversationIdentifier: identifier,
      serviceName: nil,
      sender: person,
      attachments: nil
    )
    if let target {
      let interaction = INInteraction(intent: intent, response: nil)
      interaction.direction = .incoming
      interaction.groupIdentifier = target
      try? await interaction.donate()
    }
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
