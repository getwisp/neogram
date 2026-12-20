import UIKit
import UniformTypeIdentifiers

/// Neogram in the iOS share sheet. Copies what was shared (photos, videos, files, links, text) into
/// the App Group and notes it under `share-target-data` in the group's UserDefaults, in the shape the
/// share-target plugin reads. The next time Neogram comes to the front, the plugin hands it to the
/// web app, which asks which chat to send it to (src/services/shareTarget.ts), as on Android.
///
/// The extension does not open Neogram itself: iOS gives share extensions no supported way to do
/// that, so it says where to continue instead.
final class ShareViewController: UIViewController {
    private let card = UIView()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let messageLabel = UILabel()
    private let doneButton = UIButton(type: .system)

    override func viewDidLoad() {
        super.viewDidLoad()
        buildInterface()
        Task { await receive() }
    }

    // MARK: - Receiving

    private struct Received {
        var texts: [String] = []
        var files: [[String: String]] = []
    }

    private func receive() async {
        guard let inbox = NeogramAppGroup.inboxURL,
              let defaults = UserDefaults(suiteName: NeogramAppGroup.identifier) else {
            show(message: "Neogram can't receive shares on this device yet. Reinstall the app and try again.")
            return
        }

        NeogramAppGroup.removeOldShares()
        let shareFolder = inbox.appendingPathComponent(UUID().uuidString, isDirectory: true)

        var received = Received()
        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? [])
            .flatMap { $0.attachments ?? [] }
        for provider in providers {
            await take(provider, into: shareFolder, adding: &received)
        }

        guard !received.texts.isEmpty || !received.files.isEmpty else {
            show(message: "There was nothing Neogram could take from this.")
            return
        }

        // Added to what is already waiting, so two shares in a row before opening Neogram both arrive
        var pending = defaults.dictionary(forKey: NeogramAppGroup.sharedDataKey) ?? [:]
        pending["title"] = pending["title"] ?? ""
        pending["texts"] = (pending["texts"] as? [String] ?? []) + received.texts
        pending["files"] = (pending["files"] as? [[String: String]] ?? []) + received.files
        defaults.set(pending, forKey: NeogramAppGroup.sharedDataKey)

        show(message: "Added to Neogram. Open Neogram to choose the chat to send it to.")
    }

    /// Takes one shared item: a photo, video or file as a copy in the App Group, a link or text as text
    private func take(_ provider: NSItemProvider, into folder: URL, adding received: inout Received) async {
        var file: [String: String]?
        if let type = firstType(of: provider, in: [.image, .movie]) {
            file = await copyFile(from: provider, type: type, into: folder)
            if file == nil, type == .image {
                file = await saveImage(from: provider, into: folder)
            }
        } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            guard let url = await loadItem(from: provider, type: .url) as? URL else { return }
            if url.isFileURL {
                file = await Task.detached { Self.store(url, type: nil, into: folder) }.value
            } else {
                received.texts.append(url.absoluteString)
            }
        } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            let item = await loadItem(from: provider, type: .plainText)
            if let text = item as? String {
                received.texts.append(text)
            } else if let data = item as? Data, let text = String(data: data, encoding: .utf8) {
                received.texts.append(text)
            } else {
                // A text file, as from the Files app
                file = await copyFile(from: provider, type: .plainText, into: folder)
            }
        } else if let type = firstType(of: provider, in: [.data, .item]) {
            file = await copyFile(from: provider, type: type, into: folder)
        }
        if let file {
            received.files.append(file)
        }
    }

    private func firstType(of provider: NSItemProvider, in types: [UTType]) -> UTType? {
        types.first { provider.hasItemConformingToTypeIdentifier($0.identifier) }
    }

    private func loadItem(from provider: NSItemProvider, type: UTType) async -> NSSecureCoding? {
        await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { item, _ in
                continuation.resume(returning: item)
            }
        }
    }

    /// Copies the shared file into the App Group. Done inside the handler: the file the system hands
    /// over is deleted once it returns
    private func copyFile(from provider: NSItemProvider, type: UTType, into folder: URL) async -> [String: String]? {
        await withCheckedContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                continuation.resume(returning: url.flatMap { Self.store($0, type: type, into: folder) })
            }
        }
    }

    /// An image that comes without a file, such as a screenshot shared straight from its preview
    private func saveImage(from provider: NSItemProvider, into folder: URL) async -> [String: String]? {
        let item = await loadItem(from: provider, type: .image)
        if let url = item as? URL {
            return await Task.detached { Self.store(url, type: .image, into: folder) }.value
        }
        guard let data = (item as? UIImage)?.pngData() ?? (item as? Data).flatMap({ UIImage(data: $0)?.pngData() }),
              let target = Self.newFile(named: "Image.png", in: folder),
              (try? data.write(to: target)) != nil else { return nil }
        return Self.describe(target, name: "Image.png", type: .png)
    }

    // Not bound to the main actor: the system calls the handlers above on a queue of its own

    nonisolated private static func store(_ source: URL, type: UTType?, into folder: URL) -> [String: String]? {
        let name = source.lastPathComponent.isEmpty ? "file" : source.lastPathComponent
        guard let target = newFile(named: name, in: folder) else { return nil }
        let scoped = source.startAccessingSecurityScopedResource()
        defer {
            if scoped { source.stopAccessingSecurityScopedResource() }
        }
        guard (try? FileManager.default.copyItem(at: source, to: target)) != nil else { return nil }
        return describe(target, name: name, type: type)
    }

    /// Where to put a file in the share's folder. Two shared files of the same name each keep their own copy
    nonisolated private static func newFile(named name: String, in folder: URL) -> URL? {
        let fileManager = FileManager.default
        guard (try? fileManager.createDirectory(at: folder, withIntermediateDirectories: true)) != nil else {
            return nil
        }
        let target = folder.appendingPathComponent(name)
        guard fileManager.fileExists(atPath: target.path) else { return target }
        return folder.appendingPathComponent("\(UUID().uuidString.prefix(8))-\(name)")
    }

    /// Describes a file as the share-target plugin expects it
    nonisolated private static func describe(_ file: URL, name: String, type: UTType?) -> [String: String] {
        let mimeType = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType
            ?? type?.preferredMIMEType
            ?? "application/octet-stream"
        return ["uri": file.absoluteString, "name": name, "mimeType": mimeType]
    }

    // MARK: - Interface

    private func buildInterface() {
        view.backgroundColor = UIColor.black.withAlphaComponent(0.25)

        card.backgroundColor = .secondarySystemBackground
        card.layer.cornerRadius = 16
        card.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(card)

        let title = UILabel()
        title.text = "Neogram"
        title.font = .preferredFont(forTextStyle: .headline)
        title.textAlignment = .center

        messageLabel.text = "Adding to Neogram…"
        messageLabel.font = .preferredFont(forTextStyle: .body)
        messageLabel.textColor = .secondaryLabel
        messageLabel.textAlignment = .center
        messageLabel.numberOfLines = 0

        spinner.startAnimating()

        doneButton.setTitle("Done", for: .normal)
        doneButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        doneButton.isHidden = true
        doneButton.addTarget(self, action: #selector(finish), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [title, spinner, messageLabel, doneButton])
        stack.axis = .vertical
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)

        NSLayoutConstraint.activate([
            card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            card.widthAnchor.constraint(equalToConstant: 300),
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 22),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20),
        ])
    }

    @MainActor
    private func show(message: String) {
        spinner.stopAnimating()
        spinner.isHidden = true
        messageLabel.text = message
        messageLabel.textColor = .label
        doneButton.isHidden = false
    }

    @objc private func finish() {
        extensionContext?.completeRequest(returningItems: nil)
    }
}
