import CoreNFC
import CryptoKit

/// One scan in Apple's NFC sheet, from `begin` to a single `onFinish`. Lives on the main queue.
final class NfcSession: NSObject, NFCNDEFReaderSessionDelegate {
  private let message: NFCNDEFMessage?
  private let prompts: NfcPrompts
  private let replacing: String?
  private var onFinish: (([String: Any]) -> Void)?
  private var session: NFCNDEFReaderSession?

  var isReading: Bool { message == nil }

  init(message: NFCNDEFMessage?, replacing: String?, prompts: NfcPrompts, onFinish: @escaping ([String: Any]) -> Void) {
    self.message = message
    self.prompts = prompts
    self.replacing = replacing
    self.onFinish = onFinish
    super.init()
    let session = NFCNDEFReaderSession(delegate: self, queue: .main, invalidateAfterFirstRead: false)
    session.alertMessage = prompts.ready
    self.session = session
    session.begin()
  }

  func cancel() {
    finish("cancelled")
  }

  // Required by the protocol, but CoreNFC calls `didDetect tags` instead once a delegate implements it.
  func readerSession(_ session: NFCNDEFReaderSession, didDetectNDEFs messages: [NFCNDEFMessage]) {}

  func readerSession(_ session: NFCNDEFReaderSession, didDetect tags: [NFCNDEFTag]) {
    guard self.session != nil else { return }
    guard tags.count == 1, let tag = tags.first else {
      session.alertMessage = prompts.oneOnly
      session.restartPolling()
      return
    }
    session.connect(to: tag) { error in
      guard self.session != nil else { return }
      guard error == nil else { return self.finish("error", self.prompts.failed) }
      tag.queryNDEFStatus { status, capacity, error in
        guard self.session != nil else { return }
        guard error == nil else { return self.finish("error", self.prompts.failed) }
        guard status == .readWrite || status == .readOnly else {
          return self.finish("error", self.prompts.incompatible)
        }
        if let message = self.message {
          guard status == .readWrite else { return self.finish("error", self.prompts.readOnly) }
          if capacity > 0 && capacity < message.length {
            return self.finish("tooSmall", alert: self.prompts.noSpace, details: ["capacity": capacity])
          }
        }
        self.read(tag)
      }
    }
  }

  func readerSession(_ session: NFCNDEFReaderSession, didInvalidateWithError error: Error) {
    let userCancelled = (error as? NFCReaderError)?.code == .readerSessionInvalidationErrorUserCanceled
    finish(userCancelled ? "cancelled" : "error")
  }

  private func read(_ tag: NFCNDEFTag) {
    tag.readNDEF { current, error in
      guard self.session != nil else { return }
      if let error, (error as? NFCReaderError)?.code != .ndefReaderSessionErrorZeroLengthMessage {
        return self.finish("error", self.prompts.failed)
      }
      guard let message = self.message else { return self.deliver(current) }
      if let current, current.records.contains(where: { $0.typeNameFormat != .empty }) {
        let fingerprint = self.fingerprint(tag, current)
        if fingerprint != self.replacing {
          return self.finish("occupied", alert: self.prompts.unchanged, details: ["fingerprint": fingerprint])
        }
      }
      tag.writeNDEF(message) { error in
        if error != nil {
          self.finish("error", self.prompts.failed)
        } else {
          self.finish("success", alert: self.prompts.saved)
        }
      }
    }
  }

  private func deliver(_ current: NFCNDEFMessage?) {
    for record in current?.records ?? [] {
      guard let link = record.wellKnownTypeURIPayload()?.absoluteString ?? record.wellKnownTypeTextPayload().0 else { continue }
      let url = link.trimmingCharacters(in: .whitespacesAndNewlines)
      guard ["https://linky.fit/p/npub1", "nostr://npub1", "cashu://"].contains(where: url.lowercased().hasPrefix) else { continue }
      return finish("success", alert: prompts.scanned, details: ["url": url])
    }
    finish("error", prompts.noLink)
  }

  private func fingerprint(_ tag: NFCNDEFTag, _ current: NFCNDEFMessage) -> String {
    var hash = SHA256()
    // Core NFC does not guarantee a hardware identifier in an NDEF session.
    let identifier = (tag as? NFCMiFareTag)?.identifier ?? (tag as? NFCISO15693Tag)?.identifier
      ?? (tag as? NFCISO7816Tag)?.identifier ?? (tag as? NFCFeliCaTag)?.currentIDm ?? Data()
    hash.update(data: identifier)
    for record in current.records {
      hash.update(data: [record.typeNameFormat.rawValue])
      for field in [record.type, record.identifier, record.payload] {
        hash.update(data: withUnsafeBytes(of: field.count) { Data($0) })
        hash.update(data: field)
      }
    }
    return Data(hash.finalize()).base64EncodedString()
  }

  private func finish(_ status: String, _ message: String? = nil, alert: String? = nil, details: [String: Any] = [:]) {
    guard let onFinish, let session else { return }
    self.onFinish = nil
    self.session = nil
    var result = details
    result["status"] = status
    if let message {
      result["message"] = message
      session.invalidate(errorMessage: message)
    } else {
      if let alert { session.alertMessage = alert }
      session.invalidate()
    }
    onFinish(result)
  }
}
