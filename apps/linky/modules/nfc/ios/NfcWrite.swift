import CoreNFC
import CryptoKit

/// One write in Apple's NFC sheet, from `begin` to a single `onFinish`. Lives on the main queue.
final class NfcWrite: NSObject, NFCNDEFReaderSessionDelegate {
  private let message: NFCNDEFMessage
  private let replacing: String?
  private var onFinish: (([String: Any]) -> Void)?
  private var session: NFCNDEFReaderSession?
  private var cancelledByApp = false

  init(message: NFCNDEFMessage, replacing: String?, onFinish: @escaping ([String: Any]) -> Void) {
    self.message = message
    self.replacing = replacing
    self.onFinish = onFinish
    super.init()
    let session = NFCNDEFReaderSession(delegate: self, queue: .main, invalidateAfterFirstRead: false)
    session.alertMessage = replacing == nil ? "Hold your iPhone near an NFC tag." : "Hold the same tag near your iPhone again."
    self.session = session
    session.begin()
  }

  func cancel() {
    cancelledByApp = true
    session?.invalidate()
  }

  // Required by the protocol, but CoreNFC calls `didDetect tags` instead once a delegate implements it.
  func readerSession(_ session: NFCNDEFReaderSession, didDetectNDEFs messages: [NFCNDEFMessage]) {}

  func readerSession(_ session: NFCNDEFReaderSession, didDetect tags: [NFCNDEFTag]) {
    guard tags.count == 1, let tag = tags.first else {
      session.alertMessage = "More than one NFC tag was detected. Try again with a single tag."
      session.restartPolling()
      return
    }
    session.connect(to: tag) { error in
      if let error {
        return self.finish("error", error.localizedDescription)
      }
      tag.queryNDEFStatus { status, capacity, error in
        if let error {
          return self.finish("error", error.localizedDescription)
        }
        self.write(to: tag, status: status, capacity: capacity)
      }
    }
  }

  func readerSession(_ session: NFCNDEFReaderSession, didInvalidateWithError error: Error) {
    let userCancelled = (error as? NFCReaderError)?.code == .readerSessionInvalidationErrorUserCanceled
    if cancelledByApp || userCancelled {
      finish("cancelled")
    } else {
      finish("error", error.localizedDescription)
    }
  }

  private func write(to tag: NFCNDEFTag, status: NFCNDEFStatus, capacity: Int) {
    switch status {
    case .notSupported:
      finish("error", "NFC tag does not support NDEF.")
    case .readOnly:
      finish("error", "NFC tag is read-only.")
    case .readWrite where capacity > 0 && capacity < message.length:
      finish("tooSmall", "This tag is too small.", details: ["capacity": capacity])
    case .readWrite:
      tag.readNDEF { current, error in
        guard self.session != nil, !self.cancelledByApp else { return }
        if let error, (error as? NFCReaderError)?.code != .ndefReaderSessionErrorZeroLengthMessage {
          return self.finish("error", error.localizedDescription)
        }
        if let current, current.records.contains(where: { $0.typeNameFormat != .empty }) {
          let fingerprint = self.fingerprint(tag, current)
          if fingerprint != self.replacing {
            return self.finish("occupied", "Check Linky before replacing the contents.", details: ["fingerprint": fingerprint])
          }
        }
        tag.writeNDEF(self.message) { error in
          if let error {
            self.finish("error", error.localizedDescription)
          } else {
            self.finish("success", alert: "NFC tag written successfully.")
          }
        }
      }
    @unknown default:
      finish("error", "Unknown NFC tag status.")
    }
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
