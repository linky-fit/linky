import Intents
import PDFKit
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

private enum ShareError: Error { case unavailable, groupPayment }

private struct Attachment: Identifiable {
  let id = UUID()
  let name: String
  let type: String
  let data: Data
  let preview: UIImage?

  static func read(_ provider: NSItemProvider, pdf: Bool, previewSize: Int) async throws -> Self {
    let suggestedName = provider.suggestedName
    return try await withCheckedThrowingContinuation { continuation in
      provider.loadFileRepresentation(forTypeIdentifier: (pdf ? UTType.pdf : .image).identifier) { url, _ in
        do {
          guard let url, let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
            size > 0, size <= (pdf ? 2 : 20) * 1024 * 1024 else { throw ShareError.unavailable }
          if pdf {
            let data = try Data(contentsOf: url)
            guard data.starts(with: "%PDF-".utf8) else { throw ShareError.unavailable }
            let page = PDFDocument(data: data)?.page(at: 0)
            continuation.resume(returning: Self(name: suggestedName ?? url.lastPathComponent,
              type: "application/pdf", data: data, preview: page?.thumbnail(of: CGSize(width: 120, height: 160), for: .cropBox)))
          } else {
            let image = try photo(at: url)
            guard let data = image.jpegData(compressionQuality: 0.9) else { throw ShareError.unavailable }
            let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
              kCGImageSourceThumbnailMaxPixelSize: previewSize]
            guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let small = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
            else { throw ShareError.unavailable }
            continuation.resume(returning: Self(name: "photo.jpg", type: "image/jpeg",
              data: data, preview: UIImage(cgImage: small)))
          }
        } catch { continuation.resume(throwing: error) }
      }
    }
  }

  private static func photo(at url: URL) throws -> UIImage {
    // Downsample before decoding: a full camera frame can exceed the extension's memory budget.
    let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 1280]
    if let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) {
      return UIImage(cgImage: image)
    }
    // A host sharing a UIImage directly can provide a keyed archive as public.image.
    let data = try Data(contentsOf: url, options: .mappedIfSafe)
    guard data.starts(with: "bplist00".utf8),
      let image = try NSKeyedUnarchiver.unarchivedObject(ofClass: UIImage.self, from: data),
      image.size.width > 0, image.size.height > 0 else { throw ShareError.unavailable }
    let scale = min(1280 / max(image.size.width, image.size.height), image.scale)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: size, format: format).image { _ in
      image.draw(in: CGRect(origin: .zero, size: size))
    }
  }
}

private struct RecipientAvatar: View {
  let person: Recipient
  var size: CGFloat = 46
  @State private var image: UIImage?

  var body: some View {
    Group {
      if person.isGroup {
        Image(systemName: "person.2.fill").font(.headline).foregroundStyle(size < 40 ? Color.white : Color.accentColor)
      } else if let image {
        Image(uiImage: image).resizable().scaledToFill()
      } else {
        Text(String(person.name.prefix(1)).uppercased()).font(.headline).foregroundStyle(.teal)
      }
    }
    .frame(width: size, height: size)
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

private struct SharedLink {
  let value: String
  let host: String

  init?(_ value: String) {
    guard !value.contains(where: \.isWhitespace), let url = URL(string: value),
      let scheme = url.scheme?.lowercased(), ["https", "http"].contains(scheme),
      let host = url.host, !host.isEmpty else { return nil }
    self.value = value
    self.host = host
  }

  func message(_ caption: String) -> String {
    caption.isEmpty ? value : value + "\n" + caption
  }
}

private struct ShareView: View {
  let request: NSExtensionContext
  @State private var context = ShareContext.read()
  @State private var selected: Recipient?
  @State private var text = ""
  @State private var link: SharedLink?
  @State private var search = ""
  @State private var files: [Attachment] = []
  @State private var loading = true
  @State private var invalid = false
  @State private var sending = false
  @State private var failed = false
  @State private var groupPayment = false
  @State private var sender: ShareSender?
  private enum Field { case message, search }
  @FocusState private var focus: Field?
  @Environment(\.colorScheme) private var scheme

  private var accent: Color {
    scheme == .dark ? Color(red: 0.18, green: 0.83, blue: 0.72) : Color(red: 0.03, green: 0.48, blue: 0.43)
  }
  private var outgoingText: String { link?.message(text) ?? text }
  private var empty: Bool { files.isEmpty && outgoingText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  var body: some View {
    NavigationStack {
      Group {
        if let context {
          if loading { ProgressView() }
          else if invalid { Text(context.labels.unsupported) }
          else {
            ScrollView {
              VStack(alignment: .leading, spacing: 18) {
                if focus != .search { preview(context.labels) }
                searchBar(context.labels)
                recipients(context)
              }
              .padding(.horizontal, 18)
              .padding(.vertical, 12)
            }
            .scrollDismissesKeyboard(.interactively)
            .disabled(sending || failed)
            .safeAreaInset(edge: .bottom) {
              if let selected, focus != .search && search.isEmpty {
                VStack(spacing: 0) {
                  if let people = selected.participants {
                    Text(people).font(.footnote).foregroundStyle(.secondary)
                      .lineLimit(3).padding(.horizontal).padding(.top, 8)
                  }
                  if groupPayment {
                    Text(context.labels.groupToken ?? context.labels.failed).foregroundStyle(.red).padding(.horizontal)
                  } else if failed {
                    let failure = selected.isGroup ? context.labels.groupFailed : nil
                    Text(failure ?? context.labels.failed).foregroundStyle(.red).padding(.top, 8)
                  }
                  sendButton(selected, context)
                }.background(.bar)
              }
            }
          }
        } else { Text("Open Linky and sign in to share.") }
      }
      .navigationTitle(context?.labels.title ?? "Linky")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button { request.cancelRequest(withError: CocoaError(.userCancelled)) } label: {
            Image(systemName: "xmark").foregroundStyle(.primary)
          }.accessibilityLabel(context?.labels.cancel ?? "Cancel").disabled(sending)
        }
      }
    }
    .tint(accent)
    .interactiveDismissDisabled(sending)
    .onChange(of: text) { _ in groupPayment = false }
    .task { await load() }
  }

  private func preview(_ labels: ShareContext.Labels) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      if files.count == 1, let file = files.first {
        attachment(file, labels).frame(maxWidth: .infinity)
      } else if files.count > 1 {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 6) {
            ForEach(files) { file in attachment(file, labels) }
          }
        }
      }
      if let link {
        Button {
          text = outgoingText
          self.link = nil
          focus = .message
        } label: {
          HStack(spacing: 12) {
            Image(systemName: "link").font(.title2.weight(.semibold))
              .foregroundStyle(.white).frame(width: 50, height: 50)
              .background(Color(red: 0.04, green: 0.57, blue: 0.51).gradient, in: RoundedRectangle(cornerRadius: 13))
            VStack(alignment: .leading, spacing: 3) {
              let title = (request.inputItems.first as? NSExtensionItem)?.attributedTitle?.string ?? ""
              Text(verbatim: title.isEmpty || title == link.value ? link.host : title)
                .font(.headline).lineLimit(2)
              Text(verbatim: link.value).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            }
            Spacer(minLength: 0)
            Image(systemName: "pencil").foregroundStyle(accent)
          }
          .padding(10)
          .background(Color(uiColor: .systemBackground).opacity(0.75), in: RoundedRectangle(cornerRadius: 15))
        }.buttonStyle(.plain).accessibilityHint(labels.edit ?? "Edit")
      }
      TextField(labels.message, text: $text, axis: .vertical)
        .lineLimit(1...4).focused($focus, equals: .message)
        .padding(.horizontal, 8).padding(.vertical, 5)
    }
    .padding(8)
    .background(accent.opacity(0.13), in: RoundedRectangle(cornerRadius: 22))
  }

  private func attachment(_ file: Attachment, _ labels: ShareContext.Labels) -> some View {
    Group {
      if file.type == "application/pdf" {
        HStack(spacing: 12) {
          if let image = file.preview {
            Image(uiImage: image).resizable().scaledToFit().frame(width: 56, height: 76)
          } else {
            Image(systemName: "doc.richtext").font(.largeTitle).foregroundStyle(accent)
          }
          VStack(alignment: .leading, spacing: 5) {
            Text(file.name).font(.headline).lineLimit(2).truncationMode(.middle)
            Text("PDF · " + ByteCountFormatter.string(fromByteCount: Int64(file.data.count), countStyle: .file))
              .font(.footnote).foregroundStyle(.secondary)
          }
        }
        .padding(.trailing, 40).padding(10)
        .frame(maxWidth: files.count > 1 ? 250 : .infinity, alignment: .leading)
        .background(Color(uiColor: .systemBackground).opacity(0.75))
      } else if let image = file.preview {
        if files.count == 1 {
          Image(uiImage: image).resizable().scaledToFit()
            .frame(maxWidth: 200 * image.size.width / image.size.height, maxHeight: 200)
        } else {
          Image(uiImage: image).resizable().scaledToFill().frame(width: 104, height: 104)
        }
      }
    }
    .clipShape(RoundedRectangle(cornerRadius: 15))
    .overlay(alignment: .topTrailing) {
      Button { files.removeAll { $0.id == file.id } } label: {
        Image(systemName: "xmark.circle.fill").font(.title2)
          .foregroundStyle(.white, .black.opacity(0.65)).frame(width: 44, height: 44)
      }.accessibilityLabel(labels.remove ?? "Remove attachment")
    }
  }

  private func searchBar(_ labels: ShareContext.Labels) -> some View {
    HStack {
      Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
      TextField(labels.search, text: $search)
        .autocorrectionDisabled().textInputAutocapitalization(.never)
        .focused($focus, equals: .search).submitLabel(.search)
      if !search.isEmpty {
        Button { search = "" } label: {
          Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
        }.accessibilityLabel(labels.clear ?? "Clear search")
      }
    }
    .padding(.horizontal, 12).padding(.vertical, 10)
    .background(Color(uiColor: .tertiarySystemFill), in: RoundedRectangle(cornerRadius: 13))
  }

  @ViewBuilder private func recipients(_ context: ShareContext) -> some View {
    let contacts = context.contacts.filter {
      (files.isEmpty || !$0.isGroup) && (search.isEmpty || $0.name.localizedStandardContains(search)
        || $0.participants?.localizedStandardContains(search) == true)
    }
    let recent = (context.recent ?? []).compactMap { message in
      contacts.first { $0.id == message.id }
    }
    if context.enabled && search.isEmpty && !recent.isEmpty {
      VStack(alignment: .leading, spacing: 10) {
        Text(context.labels.conversations ?? "Conversations").font(.subheadline.bold()).foregroundStyle(.secondary)
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 8) {
            ForEach(recent) { person in
              Button { select(person) } label: {
                VStack(spacing: 6) {
                  RecipientAvatar(person: person, size: 56)
                    .padding(3).overlay(Circle().strokeBorder(selected?.id == person.id ? accent : .clear, lineWidth: 2))
                  Text(person.name).font(.caption).lineLimit(1)
                }.frame(width: 72)
              }.buttonStyle(.plain).accessibilityAddTraits(selected?.id == person.id ? .isSelected : [])
            }
          }
        }
      }
    }
    if contacts.isEmpty {
      Text(search.isEmpty ? context.labels.empty : context.labels.noResult ?? "No contacts found")
        .foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.vertical)
    } else {
      rows(contacts.filter(\.isGroup), title: context.labels.groups ?? "Group conversations")
      rows(contacts.filter { !$0.isGroup }, title: context.labels.contacts ?? "Contacts")
    }
  }

  @ViewBuilder private func rows(_ contacts: [Recipient], title: String) -> some View {
    if !contacts.isEmpty {
      LazyVStack(alignment: .leading, spacing: 0) {
        Text(title).font(.subheadline.bold()).foregroundStyle(.secondary)
          .padding(.bottom, 4)
        ForEach(contacts) { person in
          let checked = selected?.id == person.id
          Button { select(person) } label: {
            HStack(spacing: 14) {
              RecipientAvatar(person: person)
              VStack(alignment: .leading, spacing: 3) {
                Text(person.name).lineLimit(2)
                if let names = person.participants, names != person.name {
                  Text(names).lineLimit(1).font(.footnote).foregroundStyle(.secondary)
                }
              }.multilineTextAlignment(.leading)
              Spacer()
              Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                .font(.title2).foregroundStyle(checked ? accent : Color(uiColor: .tertiaryLabel))
            }.padding(.vertical, 9).contentShape(Rectangle())
          }.buttonStyle(.plain).accessibilityAddTraits(checked ? .isSelected : [])
          if person.id != contacts.last?.id { Divider().padding(.leading, 60) }
        }
      }
    }
  }

  private func select(_ person: Recipient) {
    groupPayment = false
    selected = selected?.id == person.id ? nil : person
    search = ""
    focus = nil
  }

  private func sendButton(_ person: Recipient, _ context: ShareContext) -> some View {
    Button {
      focus = nil
      failed = false
      sending = true
      Task { await send(to: person, owner: context.owner) }
    } label: {
      HStack(spacing: 10) {
        RecipientAvatar(person: person, size: 34).id(person.id)
        Text(person.name).lineLimit(1)
        Spacer()
        Text(context.labels.send).fixedSize()
        if sending { ProgressView().tint(.white) }
        else { Image(systemName: "arrow.up") }
      }
      .font(.headline).foregroundStyle(.white)
      .padding(.leading, 10).padding(.trailing, 20).padding(.vertical, 10)
      .background(Color(red: 0.03, green: 0.48, blue: 0.43), in: Capsule())
    }
    .buttonStyle(.plain).disabled(empty || sending || groupPayment).opacity(empty || groupPayment ? 0.5 : 1)
    .padding(.horizontal, 18).padding(.vertical, 8)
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
          files.append(try await Attachment.read(provider, pdf: pdf, previewSize: providers.count == 1 ? 720 : 360))
        } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
          let url = try await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL, !url.isFileURL {
          parts.append(url.absoluteString)
        } else if let value = try await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
          parts.append(value)
        } else { throw ShareError.unavailable }
      }
      let value = parts.joined(separator: "\n")
      link = SharedLink(value)
      text = link == nil ? value : ""
      if !files.isEmpty && selected?.isGroup == true { selected = nil }
      invalid = empty
    } catch { invalid = true }
  }

  private func send(to person: Recipient, owner: String) async {
    defer { sending = false }
    do {
      guard let latest = ShareContext.read(), latest.owner == owner,
        latest.contacts.contains(where: { $0.id == person.id && $0.pubkey == person.pubkey && $0.members == person.members })
      else { throw ShareError.unavailable }
      let session = sender ?? ShareSender(owner: owner)
      sender = session
      try await session.send(owner: owner, to: person, text: outgoingText, files: files)
      if latest.enabled && !person.isGroup { try? await person.donate(avatar: person.cachedAvatar) }
      request.completeRequest(returningItems: nil)
    } catch ShareError.groupPayment { groupPayment = true }
    catch { failed = true }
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

  func send(owner: String, to person: Recipient, text: String, files: [Attachment]) async throws {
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
    if let members = person.members { input["to"] = members }
    else { input["to"] = person.pubkey }
    input["text"] = text
    input["nsec"] = nsec
    input["files"] = files.map { ["type": $0.type, "name": $0.name, "data": $0.data.base64EncodedString()] }
    let result = try await web.callAsyncJavaScript("return await globalThis.linkyShare(input, json => webkit.messageHandlers.sent.postMessage(json))",
      arguments: ["input": input], contentWorld: .defaultClient)
    if result as? String == "groupToken" { throw ShareError.groupPayment }
    guard result as? Bool == true else { throw ShareError.unavailable }
  }

}
