import Foundation

/// The App Group that the app and its Share Extension share: the extension leaves what was shared
/// there, the app picks it up (through the share-target plugin, see CapacitorView.swift).
///
/// Its name is not always the one in the entitlements. AltStore registers app groups under the
/// installer's own Apple developer team, so it appends the team ID to the group
/// (`group.io.github.getwisp.neogram.ABCDE12345`) and to the bundle IDs
/// (`io.github.getwisp.neogram.ABCDE12345`, `io.github.getwisp.neogram.ABCDE12345.share`), and
/// writes the groups it registered into the Info.plist of the app and of the extension, as
/// `ALTAppGroups`. The name is therefore looked up when the app runs, from the first of these that
/// the system lets this app open:
/// 1. A group AltStore wrote into the Info.plist
/// 2. The group with the same suffix the bundle ID has (for sideloading tools that do not write
///    `ALTAppGroups`)
/// 3. The group as it is in the entitlements (an app installed from Xcode)
enum NeogramAppGroup {
    static let baseIdentifier = "group.io.github.getwisp.neogram"
    private static let baseBundleIdentifier = "io.github.getwisp.neogram"
    private static let extensionBundleSuffix = ".share"

    static let identifier: String = {
        let candidates = candidateIdentifiers()
        return candidates.first(where: { groupContainer($0) != nil }) ?? candidates.last ?? baseIdentifier
    }()

    /// The group's shared folder, or nil if this app may not open the group
    static var containerURL: URL? {
        groupContainer(identifier)
    }

    // MARK: - Shares waiting for Neogram

    /// The key under which the share-target plugin looks for shares in the group's UserDefaults
    static let sharedDataKey = "share-target-data"
    /// Files of shares older than this are deleted, read by Neogram or not asked for any more
    private static let inboxMaxAge: TimeInterval = 24 * 60 * 60

    /// Where the shared files are kept until Neogram has read them, a folder for each share
    static var inboxURL: URL? {
        containerURL?.appendingPathComponent("SharedToNeogram", isDirectory: true)
    }

    /// Deletes the files of old shares. Not those still waiting to be handed to Neogram, however old
    /// they are: the app calls this before the plugin takes them out of the UserDefaults
    static func removeOldShares() {
        guard let inbox = inboxURL,
              let folders = try? FileManager.default.contentsOfDirectory(
                  at: inbox,
                  includingPropertiesForKeys: [.creationDateKey]
              ) else { return }
        let pending = UserDefaults(suiteName: identifier)?.dictionary(forKey: sharedDataKey)
        let waiting = (pending?["files"] as? [[String: String]] ?? []).compactMap { $0["uri"] }
        let cutoff = Date().addingTimeInterval(-inboxMaxAge)
        for folder in folders where !waiting.contains(where: { $0.contains("/\(folder.lastPathComponent)/") }) {
            let created = (try? folder.resourceValues(forKeys: [.creationDateKey]))?.creationDate ?? .distantPast
            if created < cutoff {
                try? FileManager.default.removeItem(at: folder)
            }
        }
    }

    // MARK: - Finding the group

    private static func groupContainer(_ groupIdentifier: String) -> URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupIdentifier)
    }

    private static func candidateIdentifiers() -> [String] {
        var candidates: [String] = []
        if let groups = Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String] {
            candidates.append(contentsOf: groups.filter { $0.hasPrefix(baseIdentifier) })
        }
        if let bundleID = Bundle.main.bundleIdentifier, bundleID.hasPrefix(baseBundleIdentifier + ".") {
            var suffix = String(bundleID.dropFirst(baseBundleIdentifier.count))
            if suffix.hasSuffix(extensionBundleSuffix) {
                suffix.removeLast(extensionBundleSuffix.count)
            }
            if !suffix.isEmpty {
                candidates.append(baseIdentifier + suffix)
            }
        }
        candidates.append(baseIdentifier)
        return candidates
    }
}
