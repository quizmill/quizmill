import AVFoundation
import UIKit

/// What the phone does when something happens in the web app: a haptic,
/// a few synthesised notes, confetti. The web app only announces the
/// moment (boot.js); everything felt and heard is decided here.
final class Feedback {
    enum Moment: String {
        case correct, wrong, sticker, finish
    }

    private let tapHaptic = UIImpactFeedbackGenerator(style: .light)
    private let thud = UIImpactFeedbackGenerator(style: .soft)
    private let heavy = UIImpactFeedbackGenerator(style: .medium)
    private let notify = UINotificationFeedbackGenerator()
    private let sound = Chimes()

    func tap() {
        tapHaptic.impactOccurred(intensity: 0.7)
        tapHaptic.prepare()
    }

    func play(_ moment: Moment) {
        switch moment {
        case .correct:
            notify.notificationOccurred(.success)
            sound.play(.correct)
        case .wrong:
            // Deliberately gentle: a soft thud and a low note, not the
            // system's error buzz. Getting one wrong is part of practice.
            thud.impactOccurred(intensity: 0.9)
            sound.play(.wrong)
        case .sticker:
            drumroll(count: 3, gap: 0.09)
            sound.play(.sticker)
        case .finish:
            drumroll(count: 5, gap: 0.11)
            sound.play(.finish)
        }
    }

    private func drumroll(count: Int, gap: TimeInterval) {
        for i in 0..<count {
            DispatchQueue.main.asyncAfter(deadline: .now() + gap * Double(i)) { [heavy] in
                heavy.impactOccurred(intensity: i == count - 1 ? 1.0 : 0.6)
            }
        }
    }
}

/// Short bell-like tunes, synthesised — no audio files to ship or license.
/// Played in the `ambient` session category: the ring/silent switch mutes
/// them, and they never interrupt music already playing.
final class Chimes {
    enum Tune {
        case correct, wrong, sticker, finish

        /// (frequency Hz, start s, length s)
        var notes: [(Double, Double, Double)] {
            switch self {
            case .correct: return [(659.25, 0, 0.18), (987.77, 0.09, 0.5)]
            case .wrong: return [(233.08, 0, 0.3)]
            case .sticker: return [(523.25, 0, 0.2), (659.25, 0.08, 0.2), (783.99, 0.16, 0.2), (1046.5, 0.24, 0.6)]
            case .finish:
                return [
                    (392.0, 0, 0.2), (523.25, 0.1, 0.2), (659.25, 0.2, 0.2), (783.99, 0.3, 0.25),
                    (1046.5, 0.42, 0.8), (1318.5, 0.42, 0.8), (1568.0, 0.56, 0.9),
                ]
            }
        }

        var gain: Float {
            switch self {
            case .wrong: return 0.22
            default: return 0.3
            }
        }
    }

    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let format = AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1)!
    private var buffers: [Tune: AVAudioPCMBuffer] = [:]
    private var wired = false

    func play(_ tune: Tune) {
        guard start() else { return }
        let buffer = buffers[tune] ?? render(tune)
        buffers[tune] = buffer
        player.scheduleBuffer(buffer, at: nil, options: .interrupts)
        player.play()
    }

    /// Bring the audio engine up on first use, and again whenever iOS has
    /// stopped it (a phone call, the app returning from the background).
    private func start() -> Bool {
        if !wired {
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: format)
            wired = true
        }
        if engine.isRunning { return true }
        do {
            try AVAudioSession.sharedInstance().setCategory(.ambient)
            try AVAudioSession.sharedInstance().setActive(true)
            try engine.start()
            return true
        } catch {
            return false
        }
    }

    /// Each note is a sine with a little octave shimmer and a fast-attack,
    /// exponential-decay envelope — which is what makes it read as a bell.
    private func render(_ tune: Tune) -> AVAudioPCMBuffer {
        let rate = format.sampleRate
        let length = tune.notes.map { $0.1 + $0.2 }.max() ?? 0.1
        let frames = AVAudioFrameCount(length * rate)
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames)!
        buffer.frameLength = frames
        let samples = buffer.floatChannelData![0]
        for i in 0..<Int(frames) { samples[i] = 0 }
        for (frequency, begin, duration) in tune.notes {
            let first = Int(begin * rate)
            let count = Int(duration * rate)
            for n in 0..<count where first + n < Int(frames) {
                let t = Double(n) / rate
                let attack = min(1, t / 0.006)
                let decay = exp(-t * 5.5 / duration)
                let wave = sin(2 * .pi * frequency * t) + 0.25 * sin(4 * .pi * frequency * t)
                samples[first + n] += Float(wave * attack * decay) * tune.gain
            }
        }
        return buffer
    }
}

/// Confetti drawn natively above the web view: a small burst where a right
/// answer landed, a full shower for a sticker or a finished round. It never
/// takes a touch.
final class ConfettiView: UIView {
    private static let colours: [UIColor] = [
        UIColor(red: 0.23, green: 0.47, blue: 0.88, alpha: 1),
        UIColor(red: 0.13, green: 0.77, blue: 0.37, alpha: 1),
        UIColor(red: 0.98, green: 0.80, blue: 0.08, alpha: 1),
        UIColor(red: 0.93, green: 0.28, blue: 0.60, alpha: 1),
        UIColor(red: 0.55, green: 0.36, blue: 0.96, alpha: 1),
        UIColor(red: 0.98, green: 0.45, blue: 0.09, alpha: 1),
    ]

    private static let shapes: [CGImage] = {
        let size = CGSize(width: 10, height: 10)
        let renderer = UIGraphicsImageRenderer(size: size)
        let square = renderer.image { context in
            UIColor.white.setFill()
            context.fill(CGRect(x: 0, y: 2, width: 10, height: 6))
        }
        let dot = renderer.image { context in
            UIColor.white.setFill()
            context.cgContext.fillEllipse(in: CGRect(origin: .zero, size: size))
        }
        return [square.cgImage, dot.cgImage].compactMap { $0 }
    }()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .clear
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    private var quiet: Bool { UIAccessibility.isReduceMotionEnabled }

    /// A pop of pieces outwards and up from one point.
    func burst(at point: CGPoint) {
        guard !quiet else { return }
        let emitter = CAEmitterLayer()
        emitter.emitterPosition = point
        emitter.emitterShape = .point
        emitter.emitterCells = cells(velocity: 260, range: 110, emission: -.pi / 2, spread: .pi * 0.9,
                                     gravity: 620, lifetime: 1.1, rate: 90, scale: 0.55)
        run(emitter, for: 0.12, lifetime: 1.4)
    }

    /// Pieces raining from the whole top edge.
    func shower() {
        guard !quiet else { return }
        let emitter = CAEmitterLayer()
        emitter.emitterPosition = CGPoint(x: bounds.midX, y: -12)
        emitter.emitterShape = .line
        emitter.emitterSize = CGSize(width: bounds.width, height: 1)
        emitter.emitterCells = cells(velocity: 190, range: 90, emission: .pi / 2, spread: .pi / 5,
                                     gravity: 240, lifetime: 4.2, rate: 26, scale: 0.8)
        run(emitter, for: 1.3, lifetime: 5.0)
    }

    private func cells(
        velocity: CGFloat, range: CGFloat, emission: CGFloat, spread: CGFloat,
        gravity: CGFloat, lifetime: Float, rate: Float, scale: CGFloat
    ) -> [CAEmitterCell] {
        var cells: [CAEmitterCell] = []
        for (index, colour) in Self.colours.enumerated() {
            let cell = CAEmitterCell()
            cell.contents = Self.shapes[index % Self.shapes.count]
            cell.color = colour.cgColor
            cell.birthRate = rate
            cell.lifetime = lifetime
            cell.lifetimeRange = lifetime * 0.25
            cell.velocity = velocity
            cell.velocityRange = range
            cell.emissionLongitude = emission
            cell.emissionRange = spread
            cell.yAcceleration = gravity
            cell.spin = 3.5
            cell.spinRange = 6
            cell.scale = scale
            cell.scaleRange = scale * 0.4
            cell.alphaSpeed = -0.9 / lifetime
            cells.append(cell)
        }
        return cells
    }

    private func run(_ emitter: CAEmitterLayer, for emitting: TimeInterval, lifetime: TimeInterval) {
        emitter.frame = bounds
        layer.addSublayer(emitter)
        DispatchQueue.main.asyncAfter(deadline: .now() + emitting) { emitter.birthRate = 0 }
        DispatchQueue.main.asyncAfter(deadline: .now() + emitting + lifetime) { emitter.removeFromSuperlayer() }
    }
}
