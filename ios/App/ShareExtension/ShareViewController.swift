import UIKit
import UniformTypeIdentifiers

/// Neogram in the iOS share sheet. Copies what was shared (photos, videos, files, links, text) into
/// the App Group and notes it under `share-target-data` in the group's UserDefaults, in the shape the
/// share-target plugin reads. It then asks iOS to open Neogram, which takes the share the moment it
/// comes to the front and asks which chat to send it to (src/services/shareTarget.ts), as on Android.
///
/// Opening the app is the part iOS does not really allow: `NSExtensionContext.open` is documented for
/// the Today widget, and in a share extension it normally answers false. `openNeogram()` tries that,
/// then the undocumented route below, and the card says where to continue when neither works.
final class ShareViewController: UIViewController {
    private let card = UIView()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let messageLabel = UILabel()
    private let debugLabel = UILabel()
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

        showWaiting(message: "Opening Neogram…")
        if await openNeogram() { return }
        show(message: "Added to Neogram. Open Neogram to choose the chat to send it to.")
    }

    // MARK: - Opening Neogram

    /// Neogram is sideloaded rather than reviewed by Apple here, so the undocumented route costs
    /// nothing: when iOS refuses it, the card in this sheet still says where to continue
    private enum Launch {
        static let triesPrivateOpen = true
        /// The build number and what was tried, in the card: this is how the routes above are
        /// checked on a phone without a cable. Temporary
        static let showsDiagnostics = true
    }

    /// Brings Neogram to the front, so it takes the share from the App Group at once. True when the
    /// documented route said yes, which is the cue that there is no sheet to show any more
    private func openNeogram() async -> Bool {
        guard let url = URL(string: "neogram://share") else { return false }
        var notes: [String] = []
        var opened = false
        if let context = extensionContext { opened = await Self.open(context, url) }
        if opened {
            finish()
            return true
        }
        notes.append("context.open: no")
        var reachedAnything = false
        if Launch.triesPrivateOpen {
            let routes = tryPrivateOpen(url)
            reachedAnything = routes.contains(": yes")
            notes.append(routes)
        }
        showDiagnostics(notes.joined(separator: " · "))

        // "Opening Neogram…" stays up long enough to be seen, and the sheet then closes itself when
        // the app looks like it came forward, instead of waiting there to be dismissed by hand
        try? await Task.sleep(nanoseconds: 600_000_000)
        if reachedAnything, hostWentToBackground {
            finish()
            return true
        }
        return false
    }

    /// The extension's scene goes to the background when the app it belongs to comes to the front,
    /// which is what the opens above aim at. It is a guess, so a wrong one only leaves the sheet up
    private var hostWentToBackground: Bool {
        viewIfLoaded?.window?.windowScene?.activationState == .background
    }

    /// The documented route. The answer does not always come when the URL cannot be opened, hence the
    /// timeout
    private static func open(_ context: NSExtensionContext, _ url: URL) async -> Bool {
        await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
            var answered = false
            let answer: (Bool) -> Void = { opened in
                guard !answered else { return }
                answered = true
                continuation.resume(returning: opened)
            }
            context.open(url, completionHandler: answer)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { answer(false) }
        }
    }

    /// The undocumented ones, in the order they are worth trying. None of them answers whether it
    /// worked, so all this reports is which of them was reachable. The `/share` in the URL is what
    /// makes the share-target plugin look for a waiting share straight away rather than at the next
    /// app launch
    private func tryPrivateOpen(_ url: URL) -> String {
        var reached: [String] = []
        let openURL = NSSelectorFromString("openURL:")

        // The UIApplication at the end of the responder chain, if a share extension has one
        var responder: UIResponder? = self
        while let current = responder {
            if current.responds(to: openURL) {
                _ = current.perform(openURL, with: url)
                reached.append("chain: yes")
                break
            }
            responder = current.next
        }
        if reached.isEmpty { reached.append("chain: none") }

        // UIApplication.shared, reached around the fact that an extension may not name it
        let sharedSelector = NSSelectorFromString("sharedApplication")
        if let applicationClass = NSClassFromString("UIApplication") {
            let classObject = applicationClass as AnyObject
            if classObject.responds(to: sharedSelector),
               let application = classObject.perform(sharedSelector)?.takeUnretainedValue() as? NSObject,
               application.responds(to: openURL) {
                _ = application.perform(openURL, with: url)
                reached.append("shared: yes")
            } else {
                reached.append("shared: none")
            }
        } else {
            reached.append("shared: no class")
        }

        // LSApplicationWorkspace, the private service that opens one app from another
        let workspaceSelector = NSSelectorFromString("defaultWorkspace")
        let openSensitive = NSSelectorFromString("openSensitiveURL:withOptions:")
        if let workspaceClass = NSClassFromString("LSApplicationWorkspace") {
            let classObject = workspaceClass as AnyObject
            if classObject.responds(to: workspaceSelector),
               let workspace = classObject.perform(workspaceSelector)?.takeUnretainedValue() as? NSObject,
               workspace.responds(to: openSensitive) {
                _ = workspace.perform(openSensitive, with: url, with: nil)
                reached.append("workspace: yes")
            } else {
                reached.append("workspace: none")
            }
        } else {
            reached.append("workspace: no class")
        }

        return reached.joined(separator: " · ")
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

        // Temporary: which build this is, and what opening Neogram tried
        debugLabel.font = .preferredFont(forTextStyle: .caption1)
        debugLabel.textColor = .tertiaryLabel
        debugLabel.textAlignment = .center
        debugLabel.numberOfLines = 0
        debugLabel.isHidden = !Launch.showsDiagnostics
        debugLabel.text = "build \(Self.buildNumber)"

        spinner.startAnimating()

        doneButton.setTitle("Done", for: .normal)
        doneButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        doneButton.isHidden = true
        doneButton.addTarget(self, action: #selector(finish), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [title, spinner, messageLabel, debugLabel, doneButton])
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
    private func showDiagnostics(_ text: String) {
        guard Launch.showsDiagnostics else { return }
        debugLabel.text = "build \(Self.buildNumber)\n" + text
    }

    private static var buildNumber: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
    }

    @MainActor
    private func showWaiting(message: String) {
        spinner.isHidden = false
        spinner.startAnimating()
        doneButton.isHidden = true
        messageLabel.text = message
        messageLabel.textColor = .secondaryLabel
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
