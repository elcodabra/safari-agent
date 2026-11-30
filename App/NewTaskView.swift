import SwiftUI
import AVFoundation
import Speech

/// New task sheet (Figma B10): site, goal (typed or dictated), then Safari opens and the agent starts.
struct NewTaskView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) var dismiss
    var startVoice = false
    @State private var url = ""
    @State private var goal = ""
    @StateObject private var voice = VoiceInput()

    /// Last few distinct sites from History, as one-tap chips.
    private var recentSites: [(host: String, url: String)] {
        var seen = Set<String>()
        return model.sessions.compactMap { s -> (String, String)? in
            guard let o = s.origin, o.hasPrefix("http"), seen.insert(s.displayHost).inserted else { return nil }
            return (s.displayHost, o)
        }.prefix(4).map { $0 }
    }
    private var canRun: Bool { !url.trimmingCharacters(in: .whitespaces).isEmpty && !goal.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("ai-week.es/talleres", text: $url)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    if !recentSites.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(recentSites, id: \.host) { r in HoplaChip(title: r.host, selected: url == r.url) { url = r.url } }
                            }
                        }
                    }
                } header: { Text("Site") }
                .hoplaRow()
                Section {
                    TextEditor(text: $goal).frame(minHeight: 110)
                        .scrollContentBackground(.hidden)
                        .accessibilityLabel("Task")
                    HStack {
                        Button {
                            if voice.isRecording { voice.stop() } else { voice.start(language: model.settings.voiceLanguage) }
                        } label: {
                            Label(voice.isRecording ? "Stop" : "Dictate", systemImage: voice.isRecording ? "stop.circle.fill" : "mic.fill")
                        }
                        .buttonStyle(.bordered)
                        .tint(voice.isRecording ? Hopla.Palette.danger : Hopla.Palette.pink)
                        .accessibilityHint("On-device speech recognition in Russian or English")
                        // Quick language switch (same setting as in Settings): RU / EN.
                        Picker("Language", selection: $model.settings.voiceLanguage) {
                            Text("RU").tag("ru-RU"); Text("EN").tag("en-US")
                        }
                        .pickerStyle(.segmented).frame(width: 110)
                        .disabled(voice.isRecording)
                        .onAppear { if model.settings.voiceLanguage == "auto" { model.settings.voiceLanguage = VoiceInput.locale("auto").identifier.replacingOccurrences(of: "_", with: "-") } }
                        .onChange(of: model.settings.voiceLanguage) { model.saveSettings() }
                        if voice.isRecording { ProgressView() }
                    }
                    if let e = voice.error { Text(e).font(.footnote).foregroundStyle(Hopla.Palette.danger) }
                } header: { Text("What should Hopla do?") } footer: {
                    Text("Hopla opens the site in Safari and starts there. You review every field and press Submit yourself.")
                }
                .hoplaRow()
            }
            .hoplaForm()
            .navigationTitle("New task")
            .navigationBarTitleDisplayMode(.inline)
            .safeAreaInset(edge: .bottom) {
                Button { run() } label: { Label("Open in Safari & run", systemImage: "sparkles") }
                    .buttonStyle(.hoplaPrimary)
                    .disabled(!canRun)
                    .opacity(canRun ? 1 : 0.5)
                    .padding(.horizontal).padding(.bottom, 8)
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { voice.stop(); dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Cancel")
                }
            }
            .onChange(of: voice.transcript) { if !voice.transcript.isEmpty { goal = voice.transcript } }
            .onAppear {
                if let p = model.newTaskPrefill { url = p.url; goal = p.goal; model.newTaskPrefill = nil }
                if url.isEmpty, let first = recentSites.first, goal.isEmpty { url = first.url }
                if startVoice { voice.start(language: model.settings.voiceLanguage) }
            }
        }
        .presentationBackground(Hopla.Palette.background)
    }

    private func run() { voice.stop(); model.run(url: url, goal: goal); dismiss() }
}

/// On-device speech: SpeechAnalyzer + SpeechTranscriber (iOS 26). Falls back to SFSpeechRecognizer
/// with requiresOnDeviceRecognition when the transcriber or its assets are not available.
@MainActor
final class VoiceInput: ObservableObject {
    @Published var transcript = ""
    @Published var isRecording = false
    @Published var error: String?

    private let engine = AVAudioEngine()
    private var analyzerTask: Task<Void, Never>?
    private var continuation: AsyncStream<AnalyzerInput>.Continuation?
    private var analyzer: SpeechAnalyzer?
    private var legacyTask: SFSpeechRecognitionTask?
    private var legacyRequest: SFSpeechAudioBufferRecognitionRequest?

    static func locale(_ setting: String) -> Locale {
        if setting != "auto" { return Locale(identifier: setting) }
        // "Automatic" used only the system language, so a Russian speaker with an English iPhone got English.
        // Prefer Russian when it is anywhere in the user's preferred languages.
        let ru = Locale.preferredLanguages.contains { $0.hasPrefix("ru") }
        return ru ? Locale(identifier: "ru-RU") : Locale(identifier: "en-US")
    }

    func start(language: String) {
        error = nil; transcript = ""
        Task {
            guard await AVAudioApplication.requestRecordPermission() else { error = "Microphone access is off. Turn it on in Settings."; return }
            let auth = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } }
            guard auth == .authorized else { error = "Speech recognition access is off. Turn it on in Settings."; return }
            let loc = Self.locale(language)
            do {
                if let l = await DictationTranscriber.supportedLocale(equivalentTo: loc) {
                    try await startAnalyzer(locale: l)
                } else {
                    try startLegacy(locale: loc)
                }
            } catch {
                self.error = "Voice input failed: \(error.localizedDescription)"
                stop()
            }
        }
    }

    private func startAnalyzer(locale: Locale) async throws {
        // DictationTranscriber is the keyboard-dictation model: tuned for short spoken commands, adds punctuation.
        let transcriber = DictationTranscriber(locale: locale, preset: .progressiveShortDictation)
        if let req = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) { try await req.downloadAndInstall() }
        let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
        await MainActor.run { self.stopEngineOnly() }
        let (stream, cont) = AsyncStream<AnalyzerInput>.makeStream()
        continuation = cont
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        self.analyzer = analyzer
        try configureSession()
        let input = engine.inputNode
        let inFormat = input.outputFormat(forBus: 0)
        let converter = format.flatMap { AVAudioConverter(from: inFormat, to: $0) }
        input.installTap(onBus: 0, bufferSize: 4096, format: inFormat) { buf, _ in
            if let converter, let format {
                let cap = AVAudioFrameCount(Double(buf.frameLength) * format.sampleRate / inFormat.sampleRate) + 16
                guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: cap) else { return }
                var fed = false
                converter.convert(to: out, error: nil) { _, status in
                    if fed { status.pointee = .noDataNow; return nil }
                    fed = true; status.pointee = .haveData; return buf
                }
                cont.yield(AnalyzerInput(buffer: out))
            } else {
                cont.yield(AnalyzerInput(buffer: buf))
            }
        }
        engine.prepare(); try engine.start()
        isRecording = true
        analyzerTask = Task { [weak self] in
            // Results are keyed by audio range. A final result can re-cover audio that an earlier final already covered,
            // so keep finals by range start and drop any that overlap the new one (this was the duplicated text).
            var finals: [(start: Double, end: Double, text: String)] = []
            do {
                try await analyzer.start(inputSequence: stream)
                for try await r in transcriber.results {
                    let t = String(r.text.characters)
                    let s = r.range.start.seconds, e = r.range.end.seconds
                    var volatile = ""
                    if r.isFinal {
                        finals.removeAll { $0.end > s + 0.01 && $0.start < e - 0.01 }
                        finals.append((s, e, t)); finals.sort { $0.start < $1.start }
                    } else {
                        volatile = t
                    }
                    let text = Self.join(finals.map(\.text) + [volatile])
                    await MainActor.run { self?.transcript = text }
                }
            } catch {
                await MainActor.run { self?.error = "Voice input failed: \(error.localizedDescription)" }
            }
        }
    }

    private func startLegacy(locale: Locale) throws {
        guard let rec = SFSpeechRecognizer(locale: locale), rec.supportsOnDeviceRecognition else {
            throw NSError(domain: "voice", code: 1, userInfo: [NSLocalizedDescriptionKey: "On-device recognition is not available for \(locale.identifier). Use the keyboard 🎤 instead."])
        }
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.requiresOnDeviceRecognition = true
        req.shouldReportPartialResults = true
        legacyRequest = req
        try configureSession()
        let input = engine.inputNode
        input.installTap(onBus: 0, bufferSize: 4096, format: input.outputFormat(forBus: 0)) { buf, _ in req.append(buf) }
        engine.prepare(); try engine.start()
        isRecording = true
        legacyTask = rec.recognitionTask(with: req) { [weak self] res, err in
            Task { @MainActor in
                if let res { self?.transcript = res.bestTranscription.formattedString }
                if err != nil || res?.isFinal == true { self?.stop() }
            }
        }
    }

    nonisolated static func join(_ parts: [String]) -> String {
        parts.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// A second tap on Dictate before the previous run fully stopped would install a second tap.
    private func stopEngineOnly() {
        if engine.isRunning { engine.stop() }
        engine.inputNode.removeTap(onBus: 0)
    }

    private func configureSession() throws {
        let s = AVAudioSession.sharedInstance()
        // .measurement turns off gain control and noise suppression, which hurt recognition. Use the voice-chat path.
        try s.setCategory(.playAndRecord, mode: .default, options: [.duckOthers, .defaultToSpeaker, .allowBluetoothHFP])
        try s.setActive(true, options: .notifyOthersOnDeactivation)
    }

    func stop() {
        guard isRecording || analyzer != nil || legacyTask != nil else { return }
        if engine.isRunning { engine.stop(); engine.inputNode.removeTap(onBus: 0) }
        continuation?.finish(); continuation = nil
        if let a = analyzer { Task { try? await a.finalizeAndFinishThroughEndOfInput() } }
        analyzer = nil
        legacyRequest?.endAudio(); legacyTask?.finish(); legacyTask = nil; legacyRequest = nil
        isRecording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
