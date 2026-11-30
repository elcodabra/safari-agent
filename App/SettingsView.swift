import SwiftUI

struct SettingsView: View {
    @EnvironmentObject var model: AppModel
    @State private var profiles = ProfileStore.all()
    @State private var confirmWipe = false
    @State private var newName = ""

    var body: some View {
        Form {
            Section {
                Picker("Active profile", selection: $model.settings.activeProfile) {
                    ForEach(profiles) { Text($0.name).tag($0.name) }
                }
                .onChange(of: model.settings.activeProfile) { model.saveSettings() }
                ForEach($profiles) { $p in
                    NavigationLink { ProfileEditor(profile: $p, onSave: { ProfileStore.saveAll(profiles) }) } label: {
                        SettingsRowLabel(symbol: p.name == model.settings.activeProfile ? "person.crop.circle.fill" : "person.crop.circle",
                                         title: p.name, subtitle: [p.fields["fullName"], p.fields["city"]].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "),
                                         tint: p.name == model.settings.activeProfile ? Hopla.Palette.coral : .white)
                    }
                }
                .onDelete { idx in
                    guard profiles.count - idx.count >= 1 else { return }
                    profiles.remove(atOffsets: idx); ProfileStore.saveAll(profiles)
                }
                HStack {
                    TextField("New profile name", text: $newName)
                    Button("Add") {
                        let n = newName.trimmingCharacters(in: .whitespaces)
                        guard !n.isEmpty, !profiles.contains(where: { $0.name == n }) else { return }
                        profiles.append(Profile(name: n, fields: Dictionary(uniqueKeysWithValues: Profile.defaultFields.map { ($0.0, "") })))
                        ProfileStore.saveAll(profiles); newName = ""
                    }
                    .disabled(newName.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            } header: { Text("Profiles") } footer: {
                Label("Email, phone and address are stored in the Keychain. Other fields stay in the app group on this device.", systemImage: "lock.fill")
                    .foregroundStyle(Hopla.Palette.device)
            }
            .hoplaRow()

            Section {
                Picker("Engine", selection: $model.settings.modelMode) {
                    Text("Automatic").tag("auto"); Text("On device").tag("device"); Text("Cloud").tag("cloud")
                }
                .pickerStyle(.segmented)
                .onChange(of: model.settings.modelMode) { model.saveSettings() }
                HStack(spacing: 8) {
                    if let e = EngineStatus.current(modelMode: model.settings.modelMode) { EngineBadge(engine: e) }
                    ModelStatusView().font(.caption).foregroundStyle(Hopla.Palette.textSecondary)
                }
            } header: { Text("AI model") } footer: {
                Text("Automatic runs Apple's on-device model when it is available and falls back to Gemini through Firebase AI Logic when it is not, or when the on-device model fails. On device only never sends page text anywhere. Cloud sends the goal and the page to Gemini; your profile values are replaced by placeholders like {email} and filled in on this iPhone.")
            }
            .hoplaRow()

            AccountSection().hoplaRow()

            Section("Voice") {
                Picker(selection: $model.settings.voiceLanguage) {
                    Text("Automatic").tag("auto"); Text("English").tag("en-US"); Text("Русский").tag("ru-RU")
                } label: { SettingsRowLabel(symbol: "mic", title: "Language") }
                .onChange(of: model.settings.voiceLanguage) { model.saveSettings() }
            }
            .hoplaRow()

            Section {
                NavigationLink { CalendarsSettingsView() } label: {
                    SettingsRowLabel(symbol: "calendar", title: "Calendars", subtitle: "Which ones Hopla checks for overlaps")
                }
                Toggle(isOn: $model.settings.shareRecipes) {
                    SettingsRowLabel(symbol: "square.and.arrow.up", title: "Share anonymous recipes", subtitle: "Roles only, never values")
                }
                .tint(Hopla.Palette.device)
                .onChange(of: model.settings.shareRecipes) { model.saveSettings() }
                Picker(selection: $model.settings.retentionDays) {
                    Text("7 days").tag(7); Text("30 days").tag(30); Text("90 days").tag(90)
                } label: { SettingsRowLabel(symbol: "clock.arrow.circlepath", title: "Keep history", subtitle: "\(model.sessions.count) sessions · at most 200") }
                .onChange(of: model.settings.retentionDays) { model.saveSettings(); SessionStore.prune(days: model.settings.retentionDays); model.reload() }
                Button("Delete all sessions", role: .destructive) { confirmWipe = true }
                    .confirmationDialog("Delete all sessions?", isPresented: $confirmWipe) {
                        Button("Delete all", role: .destructive) { SessionStore.deleteAll(); model.reload() }
                    }
            } header: { Text("Privacy & data") } footer: {
                Text("After you confirm a form, its field layout (labels and which profile field went where, never your values) is sent to a shared base so others fill that form faster. When on, the agent also asks the base for layouts of the site you are on (only the site name is sent). Sessions, values and suggestions never leave this device.")
            }
            .hoplaRow()

            Section {
                Button("Show onboarding again") { model.settings.onboarded = false; model.saveSettings() }
            }
            .hoplaRow()
        }
        .hoplaForm()
        .navigationTitle("Settings")
    }
}

struct ProfileEditor: View {
    @Binding var profile: Profile
    var onSave: () -> Void
    @State private var newKey = ""

    var body: some View {
        Form {
            Section {
                ForEach(profile.fields.keys.sorted(), id: \.self) { k in
                    VStack(alignment: .leading) {
                        Text(k + (Profile.sensitiveKeys.contains(k) ? " 🔒" : "")).font(.caption).foregroundStyle(.secondary)
                        TextField(k, text: Binding(get: { profile.fields[k] ?? "" }, set: { profile.fields[k] = $0 }))
                            .textInputAutocapitalization(.never)
                    }
                }
            }
            Section("Add field") {
                HStack {
                    TextField("key, e.g. birthDate", text: $newKey).textInputAutocapitalization(.never)
                    Button("Add") { let k = newKey.trimmingCharacters(in: .whitespaces); if !k.isEmpty { profile.fields[k] = "" }; newKey = "" }
                }
            }
        }
        .hoplaForm()
        .navigationTitle(profile.name)
        .onDisappear(perform: onSave)
    }
}
