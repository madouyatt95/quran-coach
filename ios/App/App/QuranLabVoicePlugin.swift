import AVFAudio
import Capacitor
import Foundation
import TajweedFormer

@objc(QuranLabVoicePlugin)
final class QuranLabVoicePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "QuranLabVoicePlugin"
    let jsName = "QuranLabVoice"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "download", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "warm", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reference", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startTake", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pushTake", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finishTake", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelTake", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "extractClip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "trace", returnType: CAPPluginReturnPromise)
    ]

    @MainActor private var client: TajweedClient?
    @MainActor private var model: TajweedModel?
    @MainActor private var take: Take?
    @MainActor private var lastRingBuffer: VoiceRingBuffer?

    private final class VoiceRingBuffer: @unchecked Sendable {
        private let lock = NSLock()
        private let targetRate = 16_000
        private let capacity = 16_000 * 60
        private var buffer: [Int16]
        private var totalWritten: Int64 = 0
        private var phase: Double = 0

        init() {
            buffer = [Int16](repeating: 0, count: 16_000 * 60)
        }

        func append(_ samples: [Float], sampleRate: Double) {
            guard !samples.isEmpty else { return }
            let rate = sampleRate > 1000 ? sampleRate : 48_000
            let step = max(1.0, rate / Double(targetRate))
            lock.lock()
            defer { lock.unlock() }
            var idx = phase
            let count = Double(samples.count)
            while idx < count {
                let s = samples[Int(idx)]
                let clamped = max(-1.0, min(1.0, s))
                let pcm = Int16(clamped * 32767.0)
                buffer[Int(totalWritten % Int64(capacity))] = pcm
                totalWritten += 1
                idx += step
            }
            phase = idx - count
        }

        func wavSlice(fromMs: Int, toMs: Int) -> Data? {
            lock.lock()
            let written = totalWritten
            if written < 800 {
                lock.unlock()
                return nil
            }
            let oldest = max(Int64(0), written - Int64(capacity))
            let reqStart = Int64(max(0, fromMs)) * Int64(targetRate) / 1000
            let reqEnd = Int64(max(fromMs + 250, toMs)) * Int64(targetRate) / 1000
            let start = max(oldest, min(reqStart, written - 800))
            let maxSamples = Int64(targetRate) * 45 / 10 // 4.5s max
            let end = min(written, max(start + 800, min(reqEnd, start + maxSamples)))
            let n = Int(end - start)
            if n <= 0 {
                lock.unlock()
                return nil
            }
            var pcm = [Int16](repeating: 0, count: n)
            for i in 0..<n {
                pcm[i] = buffer[Int((start + Int64(i)) % Int64(capacity))]
            }
            lock.unlock()

            let dataBytes = UInt32(n * 2)
            var wav = Data(capacity: 44 + Int(dataBytes))
            func appendU32(_ v: UInt32) {
                var le = v.littleEndian
                withUnsafeBytes(of: &le) { wav.append(contentsOf: $0) }
            }
            func appendU16(_ v: UInt16) {
                var le = v.littleEndian
                withUnsafeBytes(of: &le) { wav.append(contentsOf: $0) }
            }
            wav.append(contentsOf: [0x52, 0x49, 0x46, 0x46]) // RIFF
            appendU32(36 + dataBytes)
            wav.append(contentsOf: [0x57, 0x41, 0x56, 0x45]) // WAVE
            wav.append(contentsOf: [0x66, 0x6D, 0x74, 0x20]) // fmt 
            appendU32(16)
            appendU16(1) // PCM
            appendU16(1) // mono
            appendU32(UInt32(targetRate))
            appendU32(UInt32(targetRate * 2))
            appendU16(2)
            appendU16(16)
            wav.append(contentsOf: [0x64, 0x61, 0x74, 0x61]) // data
            appendU32(dataBytes)
            pcm.withUnsafeBytes { wav.append(contentsOf: $0) }
            return wav
        }
    }

    @MainActor
    private final class Take {
        let id: String
        let shared: Bool
        var session: TajweedSession?
        var mic: Microphone?
        var ringBuffer: VoiceRingBuffer?
        var cancelled = false
        var chunks: Task<Void, Never>?
        var events: Task<Void, Never>?
        var micPump: Task<Void, Never>?

        init(id: String, shared: Bool) {
            self.id = id
            self.shared = shared
        }

        func stopForwarding() {
            chunks?.cancel()
            events?.cancel()
            micPump?.cancel()
            mic?.stop()
            mic = nil
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let key = Bundle.main.object(forInfoDictionaryKey: "QuranLabKey") as? String,
                  key.hasPrefix("qlk_v1_") else {
                call.reject("Clé iOS absente", "native_key_missing")
                return
            }
            do {
                if client == nil { client = try TajweedClient(key: key) }
                call.resolve()
            } catch {
                reject(call, error)
            }
        }
    }

    @objc func download(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let client else { call.reject("Quran Lab indisponible", "model_missing"); return }
            do {
                try await client.prefetch { [weak self] done, total in
                    Task { @MainActor in
                        self?.notifyListeners("downloadProgress", data: ["done": done, "total": total])
                    }
                }
                call.resolve()
            } catch {
                reject(call, error)
            }
        }
    }

    @objc func warm(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let client else { call.reject("Quran Lab indisponible", "model_missing"); return }
            do {
                let ready = try await client.model()
                model = ready
                // Ensure the 114-surah local reference table is fetched & open once at warm time
                try? await ready.reference?.fetch()
                let tokens = ready.tokens
                call.resolve([
                    "context": ready.defaultContext,
                    "wordBar": tokens.wordBar ?? 1,
                    "tokenNames": (0..<tokens.count).map(tokens.name),
                    "calibration": ready.calibration.flatMap { String(data: $0.data, encoding: .utf8) } ?? ""
                ])
                // Promote Apple Neural Engine (CoreML) in the background while idle
                Task.detached(priority: .utility) { [weak self] in
                    let busy = await MainActor.run { self?.take != nil }
                    guard !busy else { return }
                    if let backend = try? await ready.prepareAccelerator(timeout: 90) {
                        #if DEBUG
                        NSLog("[QL-TRACE] accelerator=%@", backend.description)
                        #endif
                    }
                }
            } catch {
                reject(call, error)
            }
        }
    }

    @objc func reference(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let reference = model?.reference else {
                call.reject("Référence absente", "reference_missing")
                return
            }
            guard let surah = call.getInt("surah"), let ayah = call.getInt("ayah") else {
                call.reject("Verset invalide", "invalid_argument")
                return
            }
            do {
                try await reference.fetch()
                let result = try reference.units(surah: surah, ayah: ayah)
                call.resolve(["units": result.units, "wordCount": result.wordStarts.count])
            } catch {
                reject(call, error)
            }
        }
    }

    @objc func startTake(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let model, let id = call.getString("id") else {
                call.reject("Modèle indisponible", "model_missing")
                return
            }
            if let previous = take {
                previous.cancelled = true
                previous.stopForwarding()
                if let prevSession = previous.session {
                    await prevSession.cancel()
                }
                close(previous)
            }
            let run = Take(id: id, shared: call.getBool("shared") ?? false)
            let timed = call.getBool("timed") ?? false
            let lightweight = call.getBool("lightweight") ?? false
            let captureAudio = (call.getBool("captureAudio") ?? false) && !run.shared && !lightweight
            let silenceMs = min(30000, max(1000, call.getInt("silenceMs") ?? 2600))
            take = run
            do {
                var options = TajweedSessionOptions(context: model.defaultContext, endOnSilenceMs: silenceMs)
                if lightweight {
                    options.heads = ["log_probs", "conf"]
                }
                let session: TajweedSession
                if captureAudio {
                    let mic = Microphone()
                    let stream = try await mic.samples()
                    let rate = mic.sampleRate > 0 ? mic.sampleRate : 48_000
                    options.sampleRate = rate
                    let ring = VoiceRingBuffer()
                    run.mic = mic
                    run.ringBuffer = ring
                    lastRingBuffer = ring
                    session = try await model.session(options: options)
                    run.micPump = Task.detached(priority: .userInitiated) {
                        for await samples in stream {
                            if Task.isCancelled { break }
                            ring.append(samples, sampleRate: rate)
                            try? session.push(samples)
                        }
                    }
                } else {
                    session = run.shared ? try await model.session(options: options) : try await model.listen(options: options)
                }
                guard !run.cancelled else {
                    await session.cancel()
                    close(run)
                    call.reject("Prise annulée", "cancelled")
                    return
                }
                run.session = session
                run.chunks = Task { [weak self] in
                    for await chunk in session.chunks {
                        if Task.isCancelled { break }
                        var data: JSObject = ["id": id, "sounds": chunk.decoded.tokens.map(Self.sound),
                                              "settled": chunk.decoded.settled, "firstFrame": chunk.firstFrame,
                                              "endMs": chunk.endMs]
                        if !lightweight {
                            if let early = chunk.heads["inter1_log_probs"] { data["early"] = Self.headPacket(early) }
                            if let final = chunk.heads["log_probs"] { data["final"] = Self.headPacket(final) }
                            if timed {
                                if let timing = chunk.heads["timing_log_probs"] { data["timing"] = Self.headPacket(timing) }
                                if let qalqalah = chunk.heads["attr_qalqalah"] { data["qalqalah"] = Self.headPacket(qalqalah) }
                                if let gem = chunk.heads["gem"] { data["gem"] = Self.headPacket(gem) }
                            }
                        }
                        self?.notifyListeners("takeChunk", data: data)
                    }
                }
                run.events = Task { [weak self] in
                    for await event in session.events {
                        if Task.isCancelled { break }
                        self?.forward(event, id: id)
                    }
                }
                call.resolve()
            } catch {
                close(run)
                reject(call, error)
            }
        }
    }

    @objc func pushTake(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let run = take, run.shared, !run.cancelled, run.id == call.getString("id"), let session = run.session else {
                call.reject("Prise terminée", "session_closed")
                return
            }
            guard let encoded = call.getString("audio"), encoded.count <= 20_000,
                  let bytes = Data(base64Encoded: encoded), !bytes.isEmpty, bytes.count % MemoryLayout<Float>.size == 0 else {
                call.reject("Échantillon audio invalide", "invalid_argument")
                return
            }
            var samples = [Float](repeating: 0, count: bytes.count / MemoryLayout<Float>.size)
            _ = samples.withUnsafeMutableBytes { bytes.copyBytes(to: $0) }
            guard samples.allSatisfy(\.isFinite) else { call.reject("Échantillon audio invalide", "invalid_argument"); return }
            do {
                try session.push(samples)
                call.resolve()
            } catch {
                reject(call, error)
            }
        }
    }

    @objc func finishTake(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let run = take, run.id == call.getString("id"), let session = run.session else {
                call.reject("Prise terminée", "session_closed")
                return
            }
            defer {
                close(run)
            }
            do {
                let output = try await session.finish()
                var heads: [String: JSObject] = [:]
                for name in ["log_probs", "inter1_log_probs", "timing_log_probs", "gem", "attr_qalqalah"] {
                    guard let head = output[name] else { continue }
                    heads[name] = Self.headPacket(head)
                }
                call.resolve(["heads": heads, "sounds": output.decoded().tokens.map(Self.sound)])
            } catch {
                reject(call, error)
            }
        }
    }

    @objc func extractClip(_ call: CAPPluginCall) {
        Task { @MainActor in
            let ring = take?.ringBuffer ?? lastRingBuffer
            guard let ring else {
                call.resolve(["wavBase64": ""])
                return
            }
            let fromMs = max(0, (call.getInt("fromMs") ?? 0) - 220)
            let toMs = max(fromMs + 400, (call.getInt("toMs") ?? (fromMs + 1500)) + 280)
            let base64 = ring.wavSlice(fromMs: fromMs, toMs: toMs)?.base64EncodedString() ?? ""
            call.resolve(["wavBase64": base64])
        }
    }

    @objc func trace(_ call: CAPPluginCall) {
        #if DEBUG
        if let message = call.getString("message") {
            NSLog("[QL-TRACE] %@", message)
        }
        #endif
        call.resolve()
    }

    @objc func cancelTake(_ call: CAPPluginCall) {
        Task { @MainActor in
            if let run = take, run.id == call.getString("id") {
                run.cancelled = true
                run.stopForwarding()
                if let session = run.session {
                    await session.cancel()
                    close(run)
                }
            }
            call.resolve()
        }
    }

    @MainActor
    private func close(_ run: Take) {
        guard take === run else { return }
        run.stopForwarding()
        take = nil
        // The SDK releases the input but leaves the audio session in its recording category.
        let audio = AVAudioSession.sharedInstance()
        if !run.shared, audio.category == .record {
            try? audio.setCategory(.playback, mode: .default)
        }
    }

    @MainActor
    private func forward(_ event: TajweedEvent, id: String) {
        let data: JSObject
        switch event {
        case .speechStarted:
            data = ["type": "speechStarted"]
        case .interrupted(.interruption):
            data = ["type": "interrupted"]
        case .ended(.silence):
            data = ["type": "ended", "reason": "silence"]
        case .ended(.limit):
            data = ["type": "ended", "reason": "limit"]
        case .ended(.error(let error)):
            data = ["type": "ended", "reason": "error", "code": error.code]
        case .ended(.background), .ended(.interrupted):
            data = ["type": "interrupted"]
        default:
            return
        }
        notifyListeners("takeEvent", data: data.merging(["id": id]) { old, _ in old })
    }

    private func reject(_ call: CAPPluginCall, _ error: Error) {
        call.reject("Quran Lab indisponible", (error as? TajweedError)?.code ?? "engine_failed")
    }

    private static func sound(_ token: TajweedToken) -> JSObject {
        ["id": token.id, "firstMs": token.firstMs, "lastMs": token.lastMs,
         "confidence": token.confidence.map { $0 as JSValue } ?? NSNull()]
    }

    private static func headPacket(_ head: TajweedHead) -> JSObject {
        ["frames": head.frames, "classes": head.classes,
         "samples": head.values.withUnsafeBytes { Data($0).base64EncodedString() }]
    }
}
