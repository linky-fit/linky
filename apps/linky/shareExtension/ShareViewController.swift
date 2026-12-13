import Intents
import SwiftUI
import UniformTypeIdentifiers
import WebKit

final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    guard let request = extensionContext else { return }
    let host = UIHostingController(rootView: ShareView(request: request))
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }
}

private enum ShareError: Error { case unavailable }

private struct Attachment: Identifiable {
  let id = UUID()
  let name: String
  let type: String
  let data: Data
  let preview: UIImage?

  static func read(_ provider: NSItemProvider, pdf: Bool) async throws -> Self {
    let suggestedName = provider.suggestedName
    return try await withCheckedThrowingContinuation { continuation in
      provider.loadFileRepresentation(forTypeIdentifier: (pdf ? UTType.pdf : .image).identifier) { url, _ in
        do {
          guard let url, let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
            size > 0, size <= (pdf ? 2 : 20) * 1024 * 1024 else { throw ShareError.unavailable }
          if pdf {
            let data = try Data(contentsOf: url)
            guard data.starts(with: "%PDF-".utf8) else { throw ShareError.unavailable }
            continuation.resume(returning: Self(name: suggestedName ?? url.lastPathComponent,
              type: "application/pdf", data: data, preview: nil))
          } else {
            // Downsample before decoding: a full camera frame can exceed the extension's memory budget.
            let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
              kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 1280]
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let data = UIImage(cgImage: image).jpegData(compressionQuality: 0.9),
              let small = CGImageSourceCreateThumbnailAtIndex(source, 0,
                options.merging([kCGImageSourceThumbnailMaxPixelSize: 144]) { _, new in new } as CFDictionary)
            else { throw ShareError.unavailable }
            continuation.resume(returning: Self(name: "photo.jpg", type: "image/jpeg",
              data: data, preview: UIImage(cgImage: small)))
          }
        } catch { continuation.resume(throwing: error) }
      }
    }
  }
}

private struct RecipientAvatar: View {
  let person: Recipient
  @State private var image: UIImage?

  var body: some View {
    Group {
      if let image {
        Image(uiImage: image).resizable().scaledToFill()
      } else {
        Text(String(person.name.prefix(1)).uppercased()).font(.headline).foregroundStyle(.teal)
      }
    }
    .frame(width: 40, height: 40)
    .background(.teal.opacity(0.13))
    .clipShape(Circle())
    .accessibilityHidden(true)
    .task(id: person.id) {
      image = person.cachedAvatar
      let loaded = await person.avatar()
      if !Task.isCancelled { image = loaded }
    }
  }
}

private struct ShareView: View {
  let request: NSExtensionContext
  @State private var context = ShareContext.read()
  @State private var selected: Recipient?
  @State private var text = ""
  @State private var search = ""
  @State private var files: [Attachment] = []
  @State private var loading = true
  @State private var invalid = false
  @State private var sending = false
  @State private var failed = false
  @State private var sender: ShareSender?

  var body: some View {
    NavigationStack {
      Group {
        if let context {
          if loading { ProgressView() }
          else if invalid { Text(context.labels.unsupported) }
          else {
            List {
              Section {
                if !files.isEmpty {
                  ScrollView(.horizontal) {
                    HStack {
                      ForEach(files) { file in
                        VStack {
                          if let image = file.preview {
                            Image(uiImage: image).resizable().scaledToFill().frame(width: 84, height: 84).clipped().cornerRadius(12)
                          } else {
                            Image(systemName: "doc.richtext").font(.title)
                            Text(file.name).font(.caption).lineLimit(1).frame(maxWidth: 140)
                          }
                          Button(role: .destructive) { files.removeAll { $0.id == file.id } } label: {
                            Image(systemName: "minus.circle")
                          }.buttonStyle(.borderless)
                        }
                      }
                    }
                  }
                }
                TextField(context.labels.message, text: $text, axis: .vertical).lineLimit(2...6)
              }
              if let selected {
                Section {
                  row(selected)
                  Button(context.labels.change) { self.selected = nil }
                }
              } else {
                Section {
                  TextField(context.labels.search, text: $search)
                  if context.contacts.isEmpty { Text(context.labels.empty) }
                  ForEach(context.contacts.filter { search.isEmpty || $0.name.localizedCaseInsensitiveContains(search) }) { person in
                    Button { selected = person } label: { row(person) }
                  }
                }
              }
              if failed { Text(context.labels.failed).foregroundStyle(.red) }
            }.disabled(sending || failed)
          }
        } else { Text("Open Linky and sign in to share.") }
      }
      .navigationTitle("Linky")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(context?.labels.cancel ?? "Cancel") { request.cancelRequest(withError: CocoaError(.userCancelled)) }
            .disabled(sending)
        }
        ToolbarItem(placement: .confirmationAction) {
          if sending { ProgressView() }
          else if let selected, let context {
            Button(context.labels.send) {
              sending = true
              Task { await send(to: selected, owner: context.owner) }
            }.disabled(loading || invalid || (files.isEmpty && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
          }
        }
      }
    }.tint(Color(red: 0.04, green: 0.57, blue: 0.51))
      .interactiveDismissDisabled(sending)
      .task { await load() }
  }

  private func row(_ person: Recipient) -> some View {
    HStack(spacing: 12) {
      RecipientAvatar(person: person)
      Text(person.name).foregroundStyle(.primary)
    }
  }

  private func load() async {
    defer { loading = false }
    guard let context else { return }
    if context.enabled, let intent = request.intent as? INSendMessageIntent {
      selected = context.contacts.first { $0.id == intent.conversationIdentifier }
    }
    do {
      let providers = request.inputItems.compactMap { ($0 as? NSExtensionItem)?.attachments }.flatMap { $0 }
      guard !providers.isEmpty, providers.count <= 10 else { throw ShareError.unavailable }
      var parts: [String] = []
      for provider in providers {
        let pdf = provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
        if pdf || provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
          files.append(try await Attachment.read(provider, pdf: pdf))
        } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
          let url = try await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL, !url.isFileURL {
          parts.append(url.absoluteString)
        } else if let value = try await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
          parts.append(value)
        } else { throw ShareError.unavailable }
      }
      text = parts.joined(separator: "\n")
      invalid = text.isEmpty && files.isEmpty
    } catch { invalid = true }
  }

  private func send(to person: Recipient, owner: String) async {
    defer { sending = false }
    do {
      guard let latest = ShareContext.read(), latest.owner == owner,
        latest.contacts.contains(where: { $0.id == person.id && $0.pubkey == person.pubkey })
      else { throw ShareError.unavailable }
      let session = sender ?? ShareSender(owner: owner)
      sender = session
      try await session.send(owner: owner, to: person.pubkey, text: text, files: files)
      if latest.enabled { try? await person.donate(avatar: person.cachedAvatar) }
      request.completeRequest(returningItems: nil)
    } catch { failed = true }
  }
}

private final class ReceiptWriter: NSObject, WKScriptMessageHandlerWithReply {
  let owner: String
  init(owner: String) { self.owner = owner }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void) {
    do {
      guard ShareContext.read()?.owner == owner, let json = message.body as? String, var directory = ShareContext.sent else { throw ShareError.unavailable }
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try directory.setResourceValues(values)
      try Data(json.utf8).write(to: directory.appendingPathComponent(UUID().uuidString + ".json"),
        options: [.atomic, .completeFileProtection])
      replyHandler(true, nil)
    } catch { replyHandler(nil, "Unable to save message") }
  }
}

// An isolated, nonpersistent WebKit world gives linkstr WebSocket and Web Crypto.
// It only runs the bundled script. Shared links are arguments and never navigated to.
@MainActor private final class ShareSender {
  private let web: WKWebView
  private var installed = false

  init(owner: String) {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.userContentController.addScriptMessageHandler(ReceiptWriter(owner: owner), contentWorld: .defaultClient, name: "sent")
    web = WKWebView(frame: .zero, configuration: config)
  }

  func send(owner: String, to: String, text: String, files: [Attachment]) async throws {
    guard let file = ShareContext.file,
      var input = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any],
      input["owner"] as? String == owner, let nsec = ShareContext.readNsec(),
      let script = Bundle.main.url(forResource: "share", withExtension: "js")
    else { throw ShareError.unavailable }
    if !installed {
      // The initial about:blank document has no Web Crypto. A bundled origin is a secure context.
      web.loadHTMLString("<!doctype html>", baseURL: Bundle.main.bundleURL)
      let deadline = ContinuousClock.now + .seconds(10)
      while web.isLoading {
        guard ContinuousClock.now < deadline else { throw ShareError.unavailable }
        try await Task.sleep(for: .milliseconds(20))
      }
      _ = try await web.evaluateJavaScript(try String(contentsOf: script, encoding: .utf8), contentWorld: .defaultClient)
      installed = true
    }
    input.removeValue(forKey: "contacts")
    input.removeValue(forKey: "recent")
    input["to"] = to
    input["text"] = text
    input["nsec"] = nsec
    input["files"] = files.map { ["type": $0.type, "name": $0.name, "data": $0.data.base64EncodedString()] }
    let result = try await web.callAsyncJavaScript("return await globalThis.linkyShare(input, json => webkit.messageHandlers.sent.postMessage(json))",
      arguments: ["input": input], contentWorld: .defaultClient)
    guard result as? Bool == true else { throw ShareError.unavailable }
  }

}
