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
    }
    Function("sent") { (pubkey: String) in
      guard let context = ShareContext.read(), context.enabled else { return }
      context.contacts.first { $0.pubkey == pubkey }?.donate()
    }
  }
}
