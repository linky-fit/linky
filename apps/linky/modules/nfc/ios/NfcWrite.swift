import CoreNFC

/// One write in Apple's NFC sheet, from `begin` to a single `onFinish`. Lives on the main queue.
final class NfcWrite: NSObject, NFCNDEFReaderSessionDelegate {
  private let message: NFCNDEFMessage
  private var onFinish: (([String: String]) -> Void)?
  private var session: NFCNDEFReaderSession?
  private var cancelledByApp = false

  init(message: NFCNDEFMessage, onFinish: @escaping ([String: String]) -> Void) {
    self.message = message
    self.onFinish = onFinish
    super.init()
    let session = NFCNDEFReaderSession(delegate: self, queue: .main, invalidateAfterFirstRead: false)
    session.alertMessage = "Hold your iPhone near an NFC tag."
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
      finish("error", "NFC tag is too small.")
    case .readWrite:
      tag.writeNDEF(message) { error in
        if let error {
          self.finish("error", error.localizedDescription)
        } else {
          self.finish("success", alert: "NFC tag written successfully.")
        }
      }
    @unknown default:
      finish("error", "Unknown NFC tag status.")
    }
  }

  /// Our own `invalidate()` calls back into `didInvalidateWithError`, which then finds nothing left to finish.
  private func finish(_ status: String, _ message: String? = nil, alert: String? = nil) {
    guard let onFinish, let session else { return }
    self.onFinish = nil
    self.session = nil
    if let alert {
      session.alertMessage = alert
    }
    session.invalidate()
    onFinish(message.map { ["status": status, "message": $0] } ?? ["status": status])
  }
}
