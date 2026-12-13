import ExpoModulesCore
import Intents

public class LinkySharingModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LinkySharing")
    Function("setContext") { (json: String?) in
      guard var file = ShareContext.file else { return }
      let previous = ShareContext.read()
      do {
        if let json {
          try Data(json.utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
          var values = URLResourceValues()
          values.isExcludedFromBackup = true
          try file.setResourceValues(values)
        } else {
          if let sent = ShareContext.sent { try? FileManager.default.removeItem(at: sent) }
          try FileManager.default.removeItem(at: file)
        }
      } catch {
        try? FileManager.default.removeItem(at: file)
      }
      guard let current = ShareContext.read(), current.enabled else {
        INInteraction.deleteAll(completion: nil)
        return
      }
      let ids = Set(current.contacts.map(\.id))
      for person in previous?.contacts ?? [] where !ids.contains(person.id) {
        INInteraction.delete(with: person.id, completion: nil)
      }
      // Seed once on upgrade or opt-in. Live sends and notifications donate subsequent interactions.
      if previous?.recent == nil || previous?.owner != current.owner {
        for message in current.recent ?? [] {
          guard let person = current.contacts.first(where: { $0.id == message.id }) else { continue }
          Task { try? await person.donate(avatar: person.avatar(), message: message) }
        }
      }
    }
    AsyncFunction("sent") { (pubkey: String) async throws in
      guard let context = ShareContext.read(), context.enabled,
        let person = context.contacts.first(where: { $0.pubkey == pubkey }) else { return }
      try await person.donate(avatar: person.avatar())
    }
  }
}
