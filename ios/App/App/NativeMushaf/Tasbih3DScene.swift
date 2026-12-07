// Tasbih3DScene — 120fps Photorealistic 3D PBR SceneKit Tasbih (Misbaha)
// 6 Artisanal Physical Materials:
//   1. Bois d'olivier (Olive Wood + mahogany Fasila)
//   2. Ambre royal (Translucent glowing oval amber revealing crimson cord inside)
//   3. Turquoise (Veined mineral turquoise + 14-pearl silver Fasila)
//   4. Onyx noir & Or (Matte-satin obsidian black + 24k hammered gold Fasila)
//   5. Jade émeraude (Translucent imperial emerald jade + antique gold Fasila)
//   6. Perle nacrée (Iridescent champagne mother-of-pearl + silver-gold Fasila)
// + CoreMotion gyroscope living studio reflections & subtle pendulum sway
// + Top-to-bottom natural bead drag/drop physics + 11/22/33/100 milestone haptics + synthesized material sounds!
import AVFoundation
import CoreGraphics
import CoreMotion
import SceneKit
import SwiftUI
import UIKit

enum TasbihMaterial: String, CaseIterable, Identifiable {
    case oliveWood = "olive"
    case amber = "amber"
    case turquoise = "turquoise"
    case onyxGold = "onyx"
    case emeraldJade = "jade"
    case ivoryPearl = "pearl"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .oliveWood: return "Bois d'olivier"
        case .amber: return "Ambre royal"
        case .turquoise: return "Turquoise"
        case .onyxGold: return "Onyx & Or"
        case .emeraldJade: return "Jade émeraude"
        case .ivoryPearl: return "Perle nacrée"
        }
    }

    var shortTitle: String {
        switch self {
        case .oliveWood: return "Olivier"
        case .amber: return "Ambre"
        case .turquoise: return "Turquoise"
        case .onyxGold: return "Onyx"
        case .emeraldJade: return "Jade"
        case .ivoryPearl: return "Perle"
        }
    }

    var accentColor: Color {
        switch self {
        case .oliveWood: return Color(red: 0.86, green: 0.67, blue: 0.34)
        case .amber: return Color(red: 0.94, green: 0.56, blue: 0.14)
        case .turquoise: return Color(red: 0.25, green: 0.80, blue: 0.90)
        case .onyxGold: return Color(red: 0.88, green: 0.72, blue: 0.32)
        case .emeraldJade: return Color(red: 0.22, green: 0.78, blue: 0.54)
        case .ivoryPearl: return Color(red: 0.94, green: 0.89, blue: 0.82)
        }
    }

    var textTint: Color {
        switch self {
        case .oliveWood: return Color(red: 0.93, green: 0.88, blue: 0.77)
        case .amber: return Color(red: 0.95, green: 0.88, blue: 0.75)
        case .turquoise: return Color(red: 0.90, green: 0.95, blue: 0.97)
        case .onyxGold: return Color(red: 0.93, green: 0.86, blue: 0.68)
        case .emeraldJade: return Color(red: 0.88, green: 0.96, blue: 0.92)
        case .ivoryPearl: return Color(red: 0.97, green: 0.95, blue: 0.92)
        }
    }

    var isOval: Bool { self == .amber }

    var beadVerticalSpacing: Float {
        switch self {
        case .amber: return 2.34
        default: return 1.96
        }
    }
}

// MARK: - Procedural PBR Texture Generator (Cached in Memory)

@MainActor
final class TasbihTextureFactory {
    static let shared = TasbihTextureFactory()

    private var diffuseCache: [TasbihMaterial: UIImage] = [:]
    private var cordCache: [TasbihMaterial: UIImage] = [:]

    func diffuseTexture(for mat: TasbihMaterial) -> UIImage {
        if let hit = diffuseCache[mat] { return hit }
        let img: UIImage
        switch mat {
        case .oliveWood: img = generateOliveWoodTexture(size: 512)
        case .amber: img = generateAmberTexture(size: 512)
        case .turquoise: img = generateTurquoiseTexture(size: 512)
        case .onyxGold: img = generateOnyxTexture(size: 512)
        case .emeraldJade: img = generateJadeTexture(size: 512)
        case .ivoryPearl: img = generatePearlTexture(size: 512)
        }
        diffuseCache[mat] = img
        return img
    }

    func cordTexture(for mat: TasbihMaterial) -> UIImage {
        if let hit = cordCache[mat] { return hit }
        let img = generateBraidedCordTexture(for: mat, width: 128, height: 512)
        cordCache[mat] = img
        return img
    }

    private func hash2(_ ix: Int, _ iy: Int) -> Double {
        var n = ix &* 374761393 &+ iy &* 668265263
        n = (n ^ (n >> 13)) &* 1274126177
        n = n ^ (n >> 16)
        return Double(n & 0x7fffffff) / Double(0x7fffffff)
    }

    private func valueNoise(_ x: Double, _ y: Double) -> Double {
        let ix = Int(floor(x))
        let iy = Int(floor(y))
        let fx = x - floor(x)
        let fy = y - floor(y)
        let ux = fx * fx * (3.0 - 2.0 * fx)
        let uy = fy * fy * (3.0 - 2.0 * fy)
        let a = hash2(ix, iy)
        let b = hash2(ix + 1, iy)
        let c = hash2(ix, iy + 1)
        let d = hash2(ix + 1, iy + 1)
        return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
    }

    private func fbm(_ x: Double, _ y: Double, octaves: Int = 4) -> Double {
        var sum = 0.0
        var amp = 0.5
        var freq = 1.0
        for _ in 0..<octaves {
            sum += amp * valueNoise(x * freq, y * freq)
            freq *= 2.05
            amp *= 0.5
        }
        return sum
    }

    private func makeImage(width: Int, height: Int, pixels: [UInt8]) -> UIImage {
        let cs = CGColorSpaceCreateDeviceRGB()
        var buf = pixels
        let ctx = CGContext(
            data: &buf,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: cs,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!
        return UIImage(cgImage: ctx.makeImage()!)
    }

    private func generateOliveWoodTexture(size: Int) -> UIImage {
        var px = [UInt8](repeating: 255, count: size * size * 4)
        for y in 0..<size {
            let v = Double(y) / Double(size)
            for x in 0..<size {
                let u = Double(x) / Double(size)
                let angle = u * Double.pi * 2.0
                let nx = cos(angle) * 1.45 + 3.2
                let nz = sin(angle) * 1.45 + 3.2
                let ny = v * 3.8

                let warp = fbm(nx * 1.15 + ny * 0.35, nz * 1.15 + ny * 0.55, octaves: 4)
                let warp2 = fbm(nx * 2.1 + warp * 1.4, ny * 1.7 + warp * 1.2, octaves: 3)
                let dist = sqrt((nx - 3.4) * (nx - 3.4) + (ny - 1.9) * (ny - 1.9) * 0.55)
                let ringPhase = (dist * 2.6 + warp * 3.4 + warp2 * 1.4) * Double.pi * 2.0
                let ring = 0.5 + 0.5 * sin(ringPhase)
                let darkVein = pow(max(0.0, 1.0 - ring), 5.0)
                let medBand = pow(max(0.0, 1.0 - ring), 1.45) * 0.48
                let warmShade = (fbm(nx * 1.2, ny * 1.2 + 4.0, octaves: 2) - 0.5) * 0.22

                let t = max(0.0, min(1.0, darkVein * 0.90 + medBand + warmShade))
                let r = 202.0 * (1.0 - t) + 36.0 * t
                let g = 138.0 * (1.0 - t) + 16.0 * t
                let b = 60.0 * (1.0 - t) + 5.0 * t

                let idx = (y * size + x) * 4
                px[idx] = UInt8(max(0, min(255, r)))
                px[idx + 1] = UInt8(max(0, min(255, g)))
                px[idx + 2] = UInt8(max(0, min(255, b)))
                px[idx + 3] = 255
            }
        }
        return makeImage(width: size, height: size, pixels: px)
    }

    private func generateAmberTexture(size: Int) -> UIImage {
        var px = [UInt8](repeating: 255, count: size * size * 4)
        for y in 0..<size {
            let v = Double(y) / Double(size)
            for x in 0..<size {
                let u = Double(x) / Double(size)
                let angle = u * Double.pi * 2.0
                let nx = cos(angle) * 1.4 + 2.5
                let ny = v * 3.0 + sin(angle) * 0.9

                let cloud = fbm(nx * 2.2, ny * 2.2, octaves: 4)
                let glow = max(0.0, min(1.0, (cloud - 0.25) * 1.45))
                let vertDepth = sin(v * Double.pi)

                let r = 188.0 + glow * 58.0 + vertDepth * 9.0
                let g = 62.0 + glow * 92.0 + vertDepth * 22.0
                let b = 6.0 + glow * 20.0

                let idx = (y * size + x) * 4
                px[idx] = UInt8(max(0, min(255, r)))
                px[idx + 1] = UInt8(max(0, min(255, g)))
                px[idx + 2] = UInt8(max(0, min(255, b)))
                px[idx + 3] = 255
            }
        }
        return makeImage(width: size, height: size, pixels: px)
    }

    private func generateTurquoiseTexture(size: Int) -> UIImage {
        var px = [UInt8](repeating: 255, count: size * size * 4)
        for y in 0..<size {
            let v = Double(y) / Double(size)
            for x in 0..<size {
                let u = Double(x) / Double(size)
                let angle = u * Double.pi * 2.0
                let nx = cos(angle) * 1.8 + 4.1
                let nz = sin(angle) * 1.8 + 4.1
                let ny = v * 3.6

                let baseCloud = fbm(nx * 1.7 + nz * 0.5, ny * 1.7, octaves: 4)
                let n1 = fbm(nx * 3.6 + baseCloud * 1.6, ny * 3.6 + nz * 1.2, octaves: 4)
                let ridge = abs(n1 - 0.50)
                let crackMask = ridge < 0.017 ? (1.0 - ridge / 0.017) : 0.0
                let patch = fbm(nx * 1.1, ny * 1.1 + 7.3, octaves: 2)
                let vein = patch > 0.53 ? min(1.0, crackMask * ((patch - 0.53) * 6.5)) : 0.0

                var r = 24.0 + baseCloud * 36.0
                var g = 160.0 + baseCloud * 66.0
                var b = 192.0 + baseCloud * 46.0

                r = r * (1.0 - vein) + 12.0 * vein
                g = g * (1.0 - vein) + 24.0 * vein
                b = b * (1.0 - vein) + 32.0 * vein

                let idx = (y * size + x) * 4
                px[idx] = UInt8(max(0, min(255, r)))
                px[idx + 1] = UInt8(max(0, min(255, g)))
                px[idx + 2] = UInt8(max(0, min(255, b)))
                px[idx + 3] = 255
            }
        }
        return makeImage(width: size, height: size, pixels: px)
    }

    /// Deep Matte-Satin Volcanic Black Onyx with ultra-subtle mineral charcoal sheen & fine golden fleck veins
    private func generateOnyxTexture(size: Int) -> UIImage {
        var px = [UInt8](repeating: 255, count: size * size * 4)
        for y in 0..<size {
            let v = Double(y) / Double(size)
            for x in 0..<size {
                let u = Double(x) / Double(size)
                let angle = u * Double.pi * 2.0
                let nx = cos(angle) * 1.6 + 2.1
                let nz = sin(angle) * 1.6 + 2.1
                let ny = v * 3.2

                let stone = fbm(nx * 2.4, ny * 2.4 + nz * 0.8, octaves: 4)
                let veinNoise = abs(fbm(nx * 3.8 + stone * 1.4, ny * 3.8, octaves: 3) - 0.5)
                let goldLine = (veinNoise < 0.008 && fbm(nx * 1.3, ny * 1.3 + 9.0, octaves: 2) > 0.58)
                    ? (1.0 - veinNoise / 0.008) * 0.55 : 0.0

                let base = 24.0 + stone * 18.0
                let r = base + goldLine * 175.0
                let g = base + goldLine * 132.0
                let b = base + 3.0 + goldLine * 35.0

                let idx = (y * size + x) * 4
                px[idx] = UInt8(max(0, min(255, r)))
                px[idx + 1] = UInt8(max(0, min(255, g)))
                px[idx + 2] = UInt8(max(0, min(255, b)))
                px[idx + 3] = 255
            }
        }
        return makeImage(width: size, height: size, pixels: px)
    }

    /// Translucent Imperial Emerald Jade with smoky deep forest clouds & luminous jade depth
    private func generateJadeTexture(size: Int) -> UIImage {
        var px = [UInt8](repeating: 255, count: size * size * 4)
        for y in 0..<size {
            let v = Double(y) / Double(size)
            for x in 0..<size {
                let u = Double(x) / Double(size)
                let angle = u * Double.pi * 2.0
                let nx = cos(angle) * 1.5 + 3.7
                let nz = sin(angle) * 1.5 + 3.7
                let ny = v * 3.4

                let cloud = fbm(nx * 1.9 + nz * 0.6, ny * 1.9, octaves: 4)
                let wisp = fbm(nx * 3.5 + cloud * 1.8, ny * 3.5, octaves: 3)
                let t = max(0.0, min(1.0, cloud * 0.65 + wisp * 0.35))

                // Deep imperial emerald (10, 68, 46) -> luminous jade mist (52, 182, 128)
                let r = 10.0 + t * 42.0
                let g = 68.0 + t * 116.0
                let b = 46.0 + t * 82.0

                let idx = (y * size + x) * 4
                px[idx] = UInt8(max(0, min(255, r)))
                px[idx + 1] = UInt8(max(0, min(255, g)))
                px[idx + 2] = UInt8(max(0, min(255, b)))
                px[idx + 3] = 255
            }
        }
        return makeImage(width: size, height: size, pixels: px)
    }

    /// Iridescent Mother-of-Pearl / Champagne Ivory with delicate warm rose-gold nacreous swirls
    private func generatePearlTexture(size: Int) -> UIImage {
        var px = [UInt8](repeating: 255, count: size * size * 4)
        for y in 0..<size {
            let v = Double(y) / Double(size)
            for x in 0..<size {
                let u = Double(x) / Double(size)
                let angle = u * Double.pi * 2.0
                let nx = cos(angle) * 1.3 + 1.5
                let ny = v * 2.8 + sin(angle) * 0.8

                let nacre = fbm(nx * 2.0, ny * 2.0, octaves: 3)
                let irid = sin((nacre * 4.5 + v * 2.0) * Double.pi) * 0.5 + 0.5

                let r = 216.0 + nacre * 26.0 + irid * 8.0
                let g = 204.0 + nacre * 26.0 + (1.0 - irid) * 6.0
                let b = 188.0 + nacre * 28.0 + irid * 10.0

                let idx = (y * size + x) * 4
                px[idx] = UInt8(max(0, min(255, r)))
                px[idx + 1] = UInt8(max(0, min(255, g)))
                px[idx + 2] = UInt8(max(0, min(255, b)))
                px[idx + 3] = 255
            }
        }
        return makeImage(width: size, height: size, pixels: px)
    }

    private func generateBraidedCordTexture(for mat: TasbihMaterial, width: Int, height: Int) -> UIImage {
        let baseRGB: (Double, Double, Double) = {
            switch mat {
            case .oliveWood: return (212, 165, 86)   // Golden silk
            case .amber: return (142, 30, 22)        // Crimson
            case .turquoise: return (112, 168, 208)  // Sky blue
            case .onyxGold: return (186, 152, 74)    // Antique gold thread
            case .emeraldJade: return (36, 132, 92)  // Deep emerald silk
            case .ivoryPearl: return (216, 200, 174) // Champagne silk
            }
        }()
        var px = [UInt8](repeating: 255, count: width * height * 4)
        for y in 0..<height {
            let v = Double(y) / Double(height)
            for x in 0..<width {
                let u = Double(x) / Double(width)
                let twist = 0.5 + 0.5 * sin((u * 3.0 + v * 52.0) * Double.pi * 2.0)
                let strand = 0.42 + 0.58 * pow(twist, 0.75)
                let idx = (y * width + x) * 4
                px[idx] = UInt8(max(0, min(255, baseRGB.0 * strand)))
                px[idx + 1] = UInt8(max(0, min(255, baseRGB.1 * strand)))
                px[idx + 2] = UInt8(max(0, min(255, baseRGB.2 * strand)))
                px[idx + 3] = 255
            }
        }
        return makeImage(width: width, height: height, pixels: px)
    }
}

// MARK: - Synthesized Physical Bead Sound Engine (Zero external MP3s, 0ms latency!)

@MainActor
final class TasbihSoundEngine {
    static let shared = TasbihSoundEngine()
    private var players: [String: AVAudioPlayer] = [:]

    func playBeadClick(material: TasbihMaterial, isCycleComplete: Bool) {
        let key = "\(material.rawValue)_\(isCycleComplete ? "cycle" : "bead")"
        do {
            let session = AVAudioSession.sharedInstance()
            if session.category != .ambient && session.category != .playback {
                try? session.setCategory(.ambient, mode: .default, options: [.mixWithOthers])
            }
            try? session.setActive(true)

            let player: AVAudioPlayer
            if let existing = players[key] {
                player = existing
            } else {
                let wav = synthesizeClickWav(material: material, isCycle: isCycleComplete)
                let p = try AVAudioPlayer(data: wav)
                p.volume = isCycleComplete ? 0.85 : 0.65
                p.prepareToPlay()
                players[key] = p
                player = p
            }
            player.currentTime = 0
            player.play()
        } catch {}
    }

    private func synthesizeClickWav(material: TasbihMaterial, isCycle: Bool) -> Data {
        let rate = 44_100
        let duration = isCycle ? 0.14 : 0.055
        let count = Int(Double(rate) * duration)
        var pcm = [Int16](repeating: 0, count: count)

        let (f1, f2, decay): (Double, Double, Double) = {
            switch material {
            case .oliveWood: return (1180.0, 2650.0, 95.0)   // Warm hollow hardwood clack
            case .amber: return (2350.0, 4420.0, 120.0)      // Crisp resinous amber tap
            case .turquoise: return (3100.0, 5650.0, 135.0)  // Mineral stone clink
            case .onyxGold: return (1680.0, 3420.0, 125.0)   // Dense volcanic stone knock
            case .emeraldJade: return (2850.0, 5200.0, 110.0)// Clear jade chime clink
            case .ivoryPearl: return (3480.0, 6100.0, 145.0) // Delicate pearlescent tap
            }
        }()

        for i in 0..<count {
            let t = Double(i) / Double(rate)
            let env = exp(-t * decay)
            let attack = min(1.0, t / 0.0014)
            var sample = (sin(2.0 * .pi * f1 * t) * 0.62 + sin(2.0 * .pi * f2 * t) * 0.38) * env * attack
            if isCycle {
                let t2 = t - 0.045
                if t2 > 0 {
                    let env2 = exp(-t2 * 38.0) * min(1.0, t2 / 0.002)
                    sample += sin(2.0 * .pi * (f1 * 0.75) * t2) * 0.45 * env2
                }
            }
            let clamped = max(-0.98, min(0.98, sample * 0.85))
            pcm[i] = Int16(clamped * 32767.0)
        }

        let dataBytes = UInt32(count * 2)
        var wav = Data(capacity: 44 + Int(dataBytes))
        func u32(_ v: UInt32) { var le = v.littleEndian; withUnsafeBytes(of: &le) { wav.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { var le = v.littleEndian; withUnsafeBytes(of: &le) { wav.append(contentsOf: $0) } }
        wav.append(contentsOf: [0x52, 0x49, 0x46, 0x46])
        u32(36 + dataBytes)
        wav.append(contentsOf: [0x57, 0x41, 0x56, 0x45])
        wav.append(contentsOf: [0x66, 0x6D, 0x74, 0x20])
        u32(16); u16(1); u16(1)
        u32(UInt32(rate)); u32(UInt32(rate * 2))
        u16(2); u16(16)
        wav.append(contentsOf: [0x64, 0x61, 0x74, 0x61])
        u32(dataBytes)
        pcm.withUnsafeBytes { wav.append(contentsOf: $0) }
        return wav
    }
}

// MARK: - Interactive 3D SceneKit Tasbih Strand View (with Gyroscope Living Light & Milestone Haptics)

struct Tasbih3DSceneView: UIViewRepresentable {
    let material: TasbihMaterial
    let count: Int
    let target: Int
    let soundEnabled: Bool
    let strandOffsetX: Float
    var enableGyroscope: Bool = true
    var externalTriggerToken: Int = 0   // Incrementing this advances a bead cleanly (for full-screen Eyes-Closed Mosque mode!)
    let onAdvanceBead: () -> Void
    var onCycleCompleted: (() -> Void)? = nil

    func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    func makeUIView(context: Context) -> SCNView {
        let scnView = SCNView()
        scnView.backgroundColor = .black
        scnView.antialiasingMode = .multisampling4X
        scnView.preferredFramesPerSecond = 120
        scnView.isUserInteractionEnabled = true
        scnView.autoenablesDefaultLighting = false

        let scene = SCNScene()
        scene.background.contents = UIColor.black
        scnView.scene = scene

        let camNode = SCNNode()
        camNode.camera = SCNCamera()
        camNode.camera?.fieldOfView = 35
        camNode.camera?.zNear = 0.5
        camNode.camera?.zFar = 50
        camNode.position = SCNVector3(0, 0, 18.8)
        scene.rootNode.addChildNode(camNode)

        let keyLight = SCNNode()
        keyLight.light = SCNLight()
        keyLight.light?.type = .omni
        keyLight.light?.intensity = 1080
        keyLight.light?.color = UIColor(red: 1.0, green: 0.95, blue: 0.88, alpha: 1.0)
        keyLight.position = SCNVector3(-5.8, 4.6, 7.8)
        scene.rootNode.addChildNode(keyLight)

        let lowerFill = SCNNode()
        lowerFill.light = SCNLight()
        lowerFill.light?.type = .omni
        lowerFill.light?.intensity = 620
        lowerFill.light?.color = UIColor(red: 1.0, green: 0.94, blue: 0.86, alpha: 1.0)
        lowerFill.position = SCNVector3(-5.4, -4.4, 7.6)
        scene.rootNode.addChildNode(lowerFill)

        let rimLight = SCNNode()
        rimLight.light = SCNLight()
        rimLight.light?.type = .directional
        rimLight.light?.intensity = 240
        rimLight.light?.color = UIColor(red: 0.90, green: 0.93, blue: 1.0, alpha: 1.0)
        rimLight.eulerAngles = SCNVector3(-0.2, 1.25, 0)
        scene.rootNode.addChildNode(rimLight)

        let ambient = SCNNode()
        ambient.light = SCNLight()
        ambient.light?.type = .ambient
        ambient.light?.intensity = 75
        ambient.light?.color = UIColor(white: 0.92, alpha: 1.0)
        scene.rootNode.addChildNode(ambient)

        let coord = context.coordinator
        coord.scnView = scnView
        coord.scene = scene
        coord.keyLightNode = keyLight
        coord.lowerFillNode = lowerFill
        coord.lastTriggerToken = externalTriggerToken
        coord.buildStrand(material: material, offsetX: strandOffsetX, count: count)
        if enableGyroscope {
            coord.startGyroscope()
        }

        let pan = UIPanGestureRecognizer(target: coord, action: #selector(Coordinator.handlePan(_:)))
        let tap = UITapGestureRecognizer(target: coord, action: #selector(Coordinator.handleTap(_:)))
        scnView.addGestureRecognizer(pan)
        scnView.addGestureRecognizer(tap)

        return scnView
    }

    func updateUIView(_ uiView: SCNView, context: Context) {
        let coord = context.coordinator
        coord.parent = self
        if coord.currentMaterial != material || abs(coord.currentOffsetX - strandOffsetX) > 0.05 {
            coord.buildStrand(material: material, offsetX: strandOffsetX, count: count)
        } else if coord.lastObservedCount != count {
            coord.lastObservedCount = count
            coord.syncFasilaVisibility(count: count)
        }

        if externalTriggerToken != coord.lastTriggerToken {
            coord.lastTriggerToken = externalTriggerToken
            coord.triggerExternalAdvance()
        }
    }

    static func dismantleUIView(_ uiView: SCNView, coordinator: Coordinator) {
        coordinator.stopGyroscope()
    }

    // MARK: - Interactive 3D Bead Strand Physics + CoreMotion Coordinator

    @MainActor
    final class Coordinator: NSObject {
        var parent: Tasbih3DSceneView
        weak var scnView: SCNView?
        var scene: SCNScene?
        var keyLightNode: SCNNode?
        var lowerFillNode: SCNNode?
        var currentMaterial: TasbihMaterial = .oliveWood
        var currentOffsetX: Float = 1.25
        var lastObservedCount: Int = 0
        var lastTriggerToken: Int = 0

        private var strandRoot = SCNNode()
        private var upperBeads: [SCNNode] = []
        private var lowerBeads: [SCNNode] = []
        private var activePullBead: SCNNode?
        private var fasilaNode: SCNNode?
        private var isAnimatingAdvance = false
        private var dragProgress: Float = 0.0

        private let motion = CMMotionManager()
        private var smoothGX: Double = 0
        private var smoothGY: Double = 0

        private let gapSpan: Float = 4.10
        private var upperBaseY: Float { 2.05 }
        private var lowerBaseY: Float { -2.05 }

        init(parent: Tasbih3DSceneView) {
            self.parent = parent
            self.lastObservedCount = parent.count
            super.init()
        }

        deinit {
            motion.stopDeviceMotionUpdates()
        }

        func startGyroscope() {
            guard motion.isDeviceMotionAvailable, !motion.isDeviceMotionActive else { return }
            motion.deviceMotionUpdateInterval = 1.0 / 30.0
            motion.startDeviceMotionUpdates(to: .main) { [weak self] data, _ in
                guard let self, let g = data?.gravity else { return }
                // Smooth low-pass filter so reflections glide silkily without jitter
                self.smoothGX = self.smoothGX * 0.84 + max(-0.85, min(0.85, g.x)) * 0.16
                self.smoothGY = self.smoothGY * 0.84 + max(-0.85, min(0.85, g.y + 0.65)) * 0.16

                let lx = Float(-5.8 + self.smoothGX * 3.4)
                let ly = Float(4.6 + self.smoothGY * 2.2)
                self.keyLightNode?.position = SCNVector3(lx, ly, 7.8)
                self.lowerFillNode?.position = SCNVector3(lx + 0.4, -4.4 + Float(self.smoothGY * 1.6), 7.6)

                // Subtle real pendulum micro-tilt of the bead strand as you tilt the phone!
                self.strandRoot.eulerAngles.z = Float(-self.smoothGX * 0.055)
            }
        }

        func stopGyroscope() {
            motion.stopDeviceMotionUpdates()
        }

        func triggerExternalAdvance() {
            guard !isAnimatingAdvance else { return }
            commitBeadAdvance(fromProgress: 0.0)
        }

        func buildStrand(material: TasbihMaterial, offsetX: Float, count: Int) {
            guard let scene else { return }
            currentMaterial = material
            currentOffsetX = offsetX
            lastObservedCount = count
            isAnimatingAdvance = false
            dragProgress = 0

            strandRoot.removeFromParentNode()
            strandRoot = SCNNode()
            strandRoot.position = SCNVector3(offsetX, 0, 0)
            scene.rootNode.addChildNode(strandRoot)

            // 1. Slim Vertical Braided Silk Cord
            let cordRadius: CGFloat = (material == .amber || material == .emeraldJade) ? 0.064 : 0.056
            let cordGeo = SCNCylinder(radius: cordRadius, height: 22.0)
            cordGeo.radialSegmentCount = 24
            let cordMat = SCNMaterial()
            cordMat.lightingModel = .physicallyBased
            cordMat.diffuse.contents = TasbihTextureFactory.shared.cordTexture(for: material)
            cordMat.diffuse.wrapS = .repeat
            cordMat.diffuse.wrapT = .repeat
            cordMat.roughness.contents = 0.62
            cordMat.metalness.contents = (material == .onyxGold) ? 0.35 : 0.06
            if material == .amber {
                cordMat.emission.contents = UIColor(red: 0.25, green: 0.03, blue: 0.02, alpha: 1.0)
            } else if material == .emeraldJade {
                cordMat.emission.contents = UIColor(red: 0.02, green: 0.14, blue: 0.08, alpha: 1.0)
            }
            cordGeo.materials = [cordMat]
            let cordNode = SCNNode(geometry: cordGeo)
            cordNode.renderingOrder = 0
            strandRoot.addChildNode(cordNode)

            let spacing = material.beadVerticalSpacing
            upperBeads.removeAll()
            lowerBeads.removeAll()

            // 2. Upper stack (upperBeads[0] is the natural TOP->BOTTOM interactive pull bead!)
            for i in 0..<4 {
                let bead = makeBeadNode(material: material, seed: i + 10)
                bead.position = SCNVector3(0, upperBaseY + Float(i) * spacing, 0)
                strandRoot.addChildNode(bead)
                upperBeads.append(bead)
            }
            activePullBead = upperBeads.first

            // 3. Lower stack
            for i in 0..<4 {
                let bead = makeBeadNode(material: material, seed: i + 30)
                bead.position = SCNVector3(0, lowerBaseY - Float(i) * spacing, 0)
                strandRoot.addChildNode(bead)
                lowerBeads.append(bead)
            }

            // 4. Artisanal 3D Fasila Divider
            let fasila = makeFasilaNode(material: material)
            strandRoot.addChildNode(fasila)
            fasilaNode = fasila
            syncFasilaVisibility(count: count)
        }

        private func makeBeadNode(material: TasbihMaterial, seed: Int) -> SCNNode {
            let sphere = SCNSphere(radius: 0.98)
            sphere.segmentCount = 64

            let mat = SCNMaterial()
            mat.lightingModel = .physicallyBased
            mat.diffuse.contents = TasbihTextureFactory.shared.diffuseTexture(for: material)
            mat.diffuse.wrapS = .repeat
            mat.diffuse.wrapT = .repeat

            switch material {
            case .oliveWood:
                mat.roughness.contents = 0.18
                mat.metalness.contents = 0.02
                mat.clearCoat.contents = 0.85
                mat.clearCoatRoughness.contents = 0.12
            case .amber:
                mat.roughness.contents = 0.10
                mat.metalness.contents = 0.0
                mat.clearCoat.contents = 1.0
                mat.clearCoatRoughness.contents = 0.06
                mat.transparency = 0.78
                mat.transparencyMode = .aOne
                mat.emission.contents = UIColor(red: 0.28, green: 0.09, blue: 0.0, alpha: 1.0)
            case .turquoise:
                mat.roughness.contents = 0.16
                mat.metalness.contents = 0.04
                mat.clearCoat.contents = 0.90
                mat.clearCoatRoughness.contents = 0.10
            case .onyxGold:
                mat.roughness.contents = 0.34
                mat.metalness.contents = 0.12
                mat.clearCoat.contents = 0.45
                mat.clearCoatRoughness.contents = 0.26
            case .emeraldJade:
                mat.roughness.contents = 0.13
                mat.metalness.contents = 0.02
                mat.clearCoat.contents = 0.96
                mat.clearCoatRoughness.contents = 0.08
                mat.transparency = 0.88
                mat.transparencyMode = .aOne
                mat.emission.contents = UIColor(red: 0.01, green: 0.14, blue: 0.08, alpha: 1.0)
            case .ivoryPearl:
                mat.roughness.contents = 0.15
                mat.metalness.contents = 0.16
                mat.clearCoat.contents = 1.0
                mat.clearCoatRoughness.contents = 0.07
                mat.emission.contents = UIColor(red: 0.06, green: 0.05, blue: 0.04, alpha: 1.0)
            }

            sphere.materials = [mat]
            let node = SCNNode(geometry: sphere)
            if material.isOval {
                node.scale = SCNVector3(0.84, 1.18, 0.84)
                node.renderingOrder = 2
            } else {
                if material == .emeraldJade { node.renderingOrder = 2 }
                let angleY = Float((seed * 73) % 360) * .pi / 180.0
                let angleZ = Float(((seed * 41) % 50) - 25) * .pi / 180.0
                node.eulerAngles = SCNVector3(0, angleY, angleZ)
            }
            return node
        }

        private func makeFasilaNode(material: TasbihMaterial) -> SCNNode {
            let holder = SCNNode()
            switch material {
            case .oliveWood:
                let disc = SCNSphere(radius: 0.76)
                disc.segmentCount = 48
                let m = SCNMaterial()
                m.lightingModel = .physicallyBased
                m.diffuse.contents = UIColor(red: 0.42, green: 0.17, blue: 0.08, alpha: 1.0)
                m.roughness.contents = 0.14
                m.clearCoat.contents = 0.95
                disc.materials = [m]
                let n = SCNNode(geometry: disc)
                n.scale = SCNVector3(1.0, 0.42, 1.0)
                holder.addChildNode(n)
            case .amber, .emeraldJade:
                let disc = SCNSphere(radius: 0.70)
                disc.segmentCount = 48
                let m = SCNMaterial()
                m.lightingModel = .physicallyBased
                m.diffuse.contents = UIColor(red: 0.86, green: 0.66, blue: 0.24, alpha: 1.0)
                m.metalness.contents = 0.88
                m.roughness.contents = 0.18
                disc.materials = [m]
                let n = SCNNode(geometry: disc)
                n.scale = SCNVector3(1.0, 0.36, 1.0)
                holder.addChildNode(n)
            case .turquoise, .ivoryPearl:
                let core = SCNCylinder(radius: 0.56, height: 0.36)
                let metal = SCNMaterial()
                metal.lightingModel = .physicallyBased
                metal.diffuse.contents = material == .ivoryPearl
                    ? UIColor(red: 0.92, green: 0.86, blue: 0.74, alpha: 1.0)
                    : UIColor(red: 0.76, green: 0.84, blue: 0.88, alpha: 1.0)
                metal.metalness.contents = 0.92
                metal.roughness.contents = 0.16
                core.materials = [metal]
                holder.addChildNode(SCNNode(geometry: core))

                let pearls = 14
                let pearlGeo = SCNSphere(radius: 0.165)
                pearlGeo.segmentCount = 20
                pearlGeo.materials = [metal]
                for i in 0..<pearls {
                    let a = Float(i) / Float(pearls) * Float.pi * 2.0
                    let pNode = SCNNode(geometry: pearlGeo)
                    pNode.position = SCNVector3(cos(a) * 0.62, 0, sin(a) * 0.62)
                    holder.addChildNode(pNode)
                }
            case .onyxGold:
                // Gleaming 24k hammered gold ring with beaded gold filigree!
                let core = SCNCylinder(radius: 0.58, height: 0.38)
                let gold = SCNMaterial()
                gold.lightingModel = .physicallyBased
                gold.diffuse.contents = UIColor(red: 0.94, green: 0.75, blue: 0.28, alpha: 1.0)
                gold.metalness.contents = 0.95
                gold.roughness.contents = 0.18
                core.materials = [gold]
                holder.addChildNode(SCNNode(geometry: core))

                let pearls = 12
                let pearlGeo = SCNSphere(radius: 0.16)
                pearlGeo.segmentCount = 20
                pearlGeo.materials = [gold]
                for i in 0..<pearls {
                    let a = Float(i) / Float(pearls) * Float.pi * 2.0
                    let pNode = SCNNode(geometry: pearlGeo)
                    pNode.position = SCNVector3(cos(a) * 0.64, 0, sin(a) * 0.64)
                    holder.addChildNode(pNode)
                }
            }
            return holder
        }

        func syncFasilaVisibility(count: Int) {
            guard let fasila = fasilaNode else { return }
            let cycle = max(1, parent.target > 0 ? min(33, parent.target) : 33)
            let mod = count % cycle
            let spacing = currentMaterial.beadVerticalSpacing
            if count > 0 && mod == 0 {
                fasila.isHidden = false
                fasila.position = SCNVector3(0, lowerBaseY + spacing * 0.54, 0)
            } else if count > 0 && mod == 1 {
                fasila.isHidden = false
                fasila.position = SCNVector3(0, lowerBaseY - spacing * 0.52, 0)
            } else if count > 0 && mod == 2 {
                fasila.isHidden = false
                fasila.position = SCNVector3(0, lowerBaseY - spacing * 1.52, 0)
            } else if mod == cycle - 1 {
                fasila.isHidden = false
                fasila.position = SCNVector3(0, upperBaseY + spacing * 0.54, 0)
            } else {
                fasila.isHidden = true
            }
        }

        @objc func handleTap(_ g: UITapGestureRecognizer) {
            guard !isAnimatingAdvance else { return }
            commitBeadAdvance(fromProgress: 0.0)
        }

        @objc func handlePan(_ g: UIPanGestureRecognizer) {
            guard !isAnimatingAdvance, let bead = activePullBead, let view = scnView else { return }
            let dy = Float(g.translation(in: view).y)
            let velY = Float(g.velocity(in: view).y)

            switch g.state {
            case .began, .changed:
                let p = max(-0.08, min(1.04, dy / 145.0))
                dragProgress = p
                let targetY = upperBaseY - p * gapSpan
                SCNTransaction.begin()
                SCNTransaction.disableActions = true
                bead.position.y = targetY
                if !currentMaterial.isOval {
                    bead.eulerAngles.x = p * 0.65
                }
                SCNTransaction.commit()
            case .ended, .cancelled:
                if dragProgress >= 0.28 || velY > 260 {
                    commitBeadAdvance(fromProgress: max(0, dragProgress))
                } else {
                    SCNTransaction.begin()
                    SCNTransaction.animationDuration = 0.18
                    SCNTransaction.animationTimingFunction = CAMediaTimingFunction(name: .easeOut)
                    bead.position.y = upperBaseY
                    if !currentMaterial.isOval { bead.eulerAngles.x = 0 }
                    SCNTransaction.commit()
                    dragProgress = 0
                }
            default:
                break
            }
        }

        private func commitBeadAdvance(fromProgress: Float) {
            guard !isAnimatingAdvance, let pulled = activePullBead else { return }
            isAnimatingAdvance = true
            let spacing = currentMaterial.beadVerticalSpacing
            let nextCount = parent.count + 1
            let cycleLen = parent.target > 0 ? parent.target : 33
            let isCycleHit = (nextCount % cycleLen == 0)
            // Distinct eyes-closed milestone pulse at 11, 22, 33, 66, 99, 100!
            let isSubMilestone = !isCycleHit && (nextCount % 11 == 0)

            let glideDur = Double(max(0.08, (1.0 - fromProgress) * 0.16))
            SCNTransaction.begin()
            SCNTransaction.animationDuration = glideDur
            SCNTransaction.animationTimingFunction = CAMediaTimingFunction(name: .easeIn)
            pulled.position.y = lowerBaseY + spacing * 0.88
            if !currentMaterial.isOval {
                pulled.eulerAngles.x = 0.85
            }
            SCNTransaction.completionBlock = { [weak self] in
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    if isCycleHit {
                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                        self.parent.onCycleCompleted?()
                    } else if isSubMilestone {
                        // Crisp double-pulse at bead 11 / 22 so you know where you are with eyes closed!
                        UIImpactFeedbackGenerator(style: .heavy).impactOccurred(intensity: 0.85)
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.085) {
                            UIImpactFeedbackGenerator(style: .light).impactOccurred(intensity: 0.70)
                        }
                    } else {
                        UIImpactFeedbackGenerator(style: .rigid).impactOccurred(intensity: 0.72)
                    }

                    if self.parent.soundEnabled {
                        TasbihSoundEngine.shared.playBeadClick(material: self.currentMaterial, isCycleComplete: isCycleHit)
                    }

                    self.lastObservedCount = nextCount
                    self.parent.onAdvanceBead()

                    SCNTransaction.begin()
                    SCNTransaction.animationDuration = 0.16
                    SCNTransaction.animationTimingFunction = CAMediaTimingFunction(name: .easeOut)
                    pulled.position.y = self.lowerBaseY
                    for (i, b) in self.lowerBeads.enumerated() {
                        b.position.y = self.lowerBaseY - Float(i + 1) * spacing
                    }
                    for i in 1..<self.upperBeads.count {
                        self.upperBeads[i].position.y = self.upperBaseY + Float(i - 1) * spacing
                    }
                    SCNTransaction.completionBlock = { [weak self] in
                        Task { @MainActor [weak self] in
                            guard let self else { return }
                            if let bottomOut = self.lowerBeads.popLast() {
                                SCNTransaction.begin()
                                SCNTransaction.disableActions = true
                                bottomOut.position.y = self.upperBaseY + Float(self.upperBeads.count - 1) * spacing
                                if !self.currentMaterial.isOval {
                                    bottomOut.eulerAngles.x = 0
                                    bottomOut.eulerAngles.y += 1.25
                                }
                                SCNTransaction.commit()
                                self.lowerBeads.insert(pulled, at: 0)
                                self.upperBeads.removeFirst()
                                self.upperBeads.append(bottomOut)
                                self.activePullBead = self.upperBeads.first
                            }
                            self.syncFasilaVisibility(count: self.lastObservedCount)
                            self.dragProgress = 0
                            self.isAnimatingAdvance = false
                        }
                    }
                    SCNTransaction.commit()
                }
            }
            SCNTransaction.commit()
        }
    }
}
