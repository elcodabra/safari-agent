import Foundation
import SwiftUI
import AuthenticationServices
import CryptoKit
import FirebaseCore
import FirebaseAuth

/// Optional account: Sign in with Apple (OAuth 2.0 / OpenID Connect) exchanged for a Firebase Auth user.
/// The agent works without signing in. When signed in, the Firebase ID token is shared with the extension
/// (App Group `auth.json`) so shared-recipe uploads are tied to a verified user instead of a random install id.
@MainActor
final class AuthModel: NSObject, ObservableObject {
    static let shared = AuthModel()
    @Published var user: (uid: String, name: String, email: String)?
    @Published var error: String?
    private var nonce = ""
    private var handle: AuthStateDidChangeListenerHandle?

    static func configure() {
        guard Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil else { return }
        if FirebaseApp.app() == nil { FirebaseApp.configure() }
    }

    func start() {
        Self.configure()
        guard FirebaseApp.app() != nil, handle == nil else { return }
        handle = Auth.auth().addStateDidChangeListener { [weak self] _, u in
            Task { @MainActor in
                self?.user = u.map { ($0.uid, $0.displayName ?? "", $0.email ?? "") }
                await self?.shareToken(u)
            }
        }
    }

    /// Request for SignInWithAppleButton: hashed nonce binds Apple's id token to this sign-in attempt.
    func prepare(_ req: ASAuthorizationAppleIDRequest) {
        nonce = Self.randomNonce()
        req.requestedScopes = [.fullName, .email]
        req.nonce = Self.sha256(nonce)
    }

    func complete(_ result: Result<ASAuthorization, Error>) {
        switch result {
        case .failure(let e):
            if (e as? ASAuthorizationError)?.code != .canceled { error = e.localizedDescription }
        case .success(let auth):
            guard let cred = auth.credential as? ASAuthorizationAppleIDCredential,
                  let data = cred.identityToken, let idToken = String(data: data, encoding: .utf8) else {
                error = "Apple did not return an identity token."; return
            }
            let fc = OAuthProvider.appleCredential(withIDToken: idToken, rawNonce: nonce, fullName: cred.fullName)
            Task {
                do { _ = try await Auth.auth().signIn(with: fc); error = nil }
                catch { self.error = error.localizedDescription }
            }
        }
    }

    func signOut() {
        try? Auth.auth().signOut()
        try? FileManager.default.removeItem(at: AppGroup.file("auth.json"))
    }

    /// The extension can't run Firebase Auth UI; it gets a short-lived ID token (refreshed on app launch).
    private func shareToken(_ u: FirebaseAuth.User?) async {
        let url = AppGroup.file("auth.json")
        guard let u, let t = try? await u.getIDToken() else { try? FileManager.default.removeItem(at: url); return }
        let j: [String: Any] = ["uid": u.uid, "idToken": t, "at": Date().timeIntervalSince1970]
        if let d = try? JSONSerialization.data(withJSONObject: j) { try? AppGroup.writeAtomic(d, to: url) }
    }

    private static func randomNonce(_ n: Int = 32) -> String {
        let chars = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._")
        var out = ""; var rng = SystemRandomNumberGenerator()
        for _ in 0..<n { out.append(chars[Int(rng.next() % UInt64(chars.count))]) }
        return out
    }
    private static func sha256(_ s: String) -> String {
        SHA256.hash(data: Data(s.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

struct AccountSection: View {
    @ObservedObject var auth = AuthModel.shared
    var body: some View {
        Section {
            if let u = auth.user {
                Label(u.name.isEmpty ? (u.email.isEmpty ? "Signed in with Apple" : u.email) : u.name, systemImage: "person.crop.circle.badge.checkmark")
                Button("Sign out", role: .destructive) { auth.signOut() }
            } else {
                SignInWithAppleButton(.signIn, onRequest: auth.prepare, onCompletion: auth.complete)
                    .signInWithAppleButtonStyle(.white)
                    .frame(height: 44)
            }
            if let e = auth.error { Text(e).font(.footnote).foregroundStyle(.red) }
        } header: { Text("Account") } footer: {
            Text("Optional. Sign in with Apple through Firebase Authentication. Shared recipes you upload are then tied to a verified account (only an anonymous user id is stored). Your profile and sessions never leave this device.")
        }
    }
}
