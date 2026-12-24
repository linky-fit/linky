import CoreNFC
import ExpoModulesCore

/// `LinkyNfc`: writes a Linky link to an NFC tag. Its state lives on the main queue, where the reader session reports too.
public final class NfcModule: Module {
  private var write: NfcWrite?

  public func definition() -> ModuleDefinition {
    Name("LinkyNfc")

    Function("isSupported") { NFCNDEFReaderSession.readingAvailable }

    AsyncFunction("writeUri") { (url: String, replacing: String?, promise: Promise) in
      guard self.write == nil else {
        return promise.resolve(["status": "busy"])
      }
      guard NFCNDEFReaderSession.readingAvailable else {
        return promise.resolve(["status": "unsupported"])
      }
      guard let message = Self.uriMessage(url) else {
        return promise.resolve(["status": "error", "message": "Unsupported NFC payload."])
      }
      self.write = NfcWrite(message: message, replacing: replacing) { [weak self] result in
        self?.write = nil
        promise.resolve(result)
      }
    }.runOnQueue(.main)

    AsyncFunction("cancelWrite") {
      self.write?.cancel()
    }.runOnQueue(.main)
  }

  private static func uriMessage(_ rawUrl: String) -> NFCNDEFMessage? {
    let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
    let lowercased = trimmed.lowercased()
    guard ["https://linky.fit/p/npub1", "nostr://", "cashu://", "nostrconnect://"].contains(where: lowercased.hasPrefix),
          let url = URL(string: trimmed),
          let record = NFCNDEFPayload.wellKnownTypeURIPayload(url: url) else {
      return nil
    }
    return NFCNDEFMessage(records: [record])
  }
}
