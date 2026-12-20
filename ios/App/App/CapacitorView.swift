import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        NeogramViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

class NeogramViewController: CAPBridgeViewController {
    /// The share-target plugin reads what the Share Extension left in the App Group. Its group is
    /// set here rather than in capacitor.config.ts, since a sideloading tool such as AltStore
    /// renames it on install (see NeogramAppGroup.swift)
    override func instanceDescriptor() -> InstanceDescriptor {
        // Before the plugins load: the share-target plugin then takes the waiting shares, and their
        // files could no longer be told from old ones
        NeogramAppGroup.removeOldShares()

        let descriptor = super.instanceDescriptor()
        var plugins = descriptor.pluginConfigurations as? [String: Any] ?? [:]
        var shareTarget = plugins["CapacitorShareTarget"] as? [String: Any] ?? [:]
        shareTarget["appGroupId"] = NeogramAppGroup.identifier
        plugins["CapacitorShareTarget"] = shareTarget
        descriptor.pluginConfigurations = plugins
        return descriptor
    }

    override func capacitorDidLoad() {
        // Swiping in from the left edge goes back through the web view's history, as it does in
        // Safari. On a phone an open chat has its own history entry (src/App.tsx), so the swipe
        // returns to the chat list
        webView?.allowsBackForwardNavigationGestures = true
        // The page itself never scrolls (the chat list and the chat scroll inside it), so dragging
        // the header or the composer must not pull the whole app around like a web page. The lists
        // keep their own bounce
        webView?.scrollView.bounces = false
        webView?.scrollView.alwaysBounceVertical = false
    }
}
