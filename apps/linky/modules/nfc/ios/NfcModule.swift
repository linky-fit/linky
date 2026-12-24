import CoreNFC
import ExpoModulesCore

struct NfcPrompts: Record {
  @Field var ready = ""
  @Field var oneOnly = ""
  @Field var incompatible = ""
  @Field var readOnly = ""
  @Field var unchanged = ""
  @Field var noSpace = ""
  @Field var saved = ""
  @Field var scanned = ""
  @Field var noLink = ""
  @Field var failed = ""
}

/// Core NFC and the Expo entry points share the main queue.
public final class NfcModule: Module {
  private var active: NfcSession?

  public func definition() -> ModuleDefinition {
    Name("LinkyNfc")

    Function("isSupported") { NFCNDEFReaderSession.readingAvailable }

    AsyncFunction("writeUri") { (url: String, replacing: String?, prompts: NfcPrompts, promise: Promise) in
      guard let message = Self.uriMessage(url) else {
        return promise.resolve(["status": "error"])
      }
      self.begin(message, replacing, prompts, promise)
    }.runOnQueue(.main)

    AsyncFunction("readTag") { (prompts: NfcPrompts, promise: Promise) in
      self.begin(nil, nil, prompts, promise)
    }.runOnQueue(.main)

    AsyncFunction("cancelRead") {
      if self.active?.isReading == true { self.active?.cancel() }
    }.runOnQueue(.main)

    AsyncFunction("cancelWrite") {
      if self.active?.isReading == false { self.active?.cancel() }
    }.runOnQueue(.main)
  }

  private func begin(_ message: NFCNDEFMessage?, _ replacing: String?, _ prompts: NfcPrompts, _ promise: Promise) {
    guard active == nil else { return promise.resolve(["status": "busy"]) }
    guard NFCNDEFReaderSession.readingAvailable else {
      return promise.resolve(["status": "unsupported"])
    }
    active = NfcSession(message: message, replacing: replacing, prompts: prompts) { [weak self] result in
      self?.active = nil
      promise.resolve(result)
    }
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
