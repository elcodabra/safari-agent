import UIKit
import SwiftUI
import UniformTypeIdentifiers

/// "Share → Hopla": takes a URL (from Safari, Notes, Messages...), asks for a goal,
/// writes a pending task to the App Group and opens Safari.
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        Task { @MainActor in
            let url = await Self.sharedURL(from: extensionContext)
            let host = UIHostingController(rootView: ShareGoalView(url: url?.absoluteString ?? "",
                onRun: { [weak self] u, goal in self?.run(url: u, goal: goal) },
                onCancel: { [weak self] in self?.extensionContext?.cancelRequest(withError: NSError(domain: "cancel", code: 0)) }))
            addChild(host); host.view.frame = view.bounds; host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(host.view); host.didMove(toParent: self)
        }
    }

    static func sharedURL(from ctx: NSExtensionContext?) async -> URL? {
        for item in (ctx?.inputItems as? [NSExtensionItem]) ?? [] {
            for p in item.attachments ?? [] {
                if p.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                   let u = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL { return u }
                if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                   let s = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String,
                   let r = s.range(of: #"https?://\S+"#, options: .regularExpression) { return URL(string: String(s[r])) }
            }
        }
        return nil
    }

    func run(url: String, goal: String) {
        var u = url.trimmingCharacters(in: .whitespacesAndNewlines)
        if !u.contains("://") { u = "https://" + u }
        PendingTask.create(url: u, goal: goal)
        guard let link = SafariLink.url(u) else { return }
        // Share extensions cannot call UIApplication.open; walk the responder chain to the host app's opener.
        var r: UIResponder? = self
        while let cur = r {
            if let app = cur as? UIApplication { app.open(link); break }
            r = cur.next
        }
        extensionContext?.completeRequest(returningItems: nil)
    }
}

struct ShareGoalView: View {
    @State var url: String
    @State private var goal = ""
    var onRun: (String, String) -> Void
    var onCancel: () -> Void

    var body: some View {
        NavigationStack {
            Form {
                Section("Site") { TextField("https://…", text: $url).keyboardType(.URL).textInputAutocapitalization(.never) }
                Section("Goal") { TextEditor(text: $goal).frame(minHeight: 100) }
                Text("Safari opens this site and the agent starts. Tap 🎤 on the keyboard to dictate.").font(.footnote).foregroundStyle(.secondary)
            }
            .navigationTitle("Hopla")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: onCancel) }
                ToolbarItem(placement: .confirmationAction) { Button("Run") { onRun(url, goal) }.disabled(url.isEmpty || goal.isEmpty) }
            }
        }
    }
}
