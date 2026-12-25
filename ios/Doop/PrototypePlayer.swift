import Foundation
import SwiftUI
import UIKit

/// How an overlay opens. This is the native form of the settings in
/// shared/prototype.ts: centred by default, against an edge or corner of the
/// screen under it, or anchored to the element that opened it.
struct PrototypeOverlaySettings: Equatable {
    enum Position: Equatable {
        case center
        case topLeft
        case topCenter
        case topRight
        case bottomLeft
        case bottomCenter
        case bottomRight
        case anchor

        init?(attribute: String) {
            switch attribute {
            case "center": self = .center
            case "top-left": self = .topLeft
            case "top-center": self = .topCenter
            case "top-right": self = .topRight
            case "bottom-left": self = .bottomLeft
            case "bottom-center": self = .bottomCenter
            case "bottom-right": self = .bottomRight
            case "anchor": self = .anchor
            default: return nil
            }
        }
    }

    var position: Position
    var offsetX: Double
    var offsetY: Double
    var closeOutside: Bool
    var backdrop: Bool

    init(position: Position = .center, offsetX: Double = 0, offsetY: Double = 0, closeOutside: Bool = true, backdrop: Bool? = nil) {
        self.position = position
        self.offsetX = offsetX
        self.offsetY = offsetY
        self.closeOutside = closeOutside
        self.backdrop = backdrop ?? (position == .center)
    }
}

/// One prototype interaction parsed from an element. This mirrors the
/// attribute grammar in shared/prototype.ts. Click, press, hover and delay are
/// recognized natively; key interactions use hardware-keyboard commands when a
/// hardware keyboard is attached.
struct PrototypeInteraction: Equatable {
    enum Trigger: Equatable {
        case click
        case hover
        case press
        case delay(Int)
        case key(String)
    }

    enum Action: Equatable {
        case navigate(String)
        case back
        case overlay(String)
        case swapOverlay(String)
        case closeOverlay
        case scrollTo(String)
        case url(String)
    }

    enum Transition: String, Equatable {
        case instant
        case dissolve
        case slideLeft
        case slideRight
        case slideUp
        case slideDown
        case pushLeft
        case pushRight

        init?(attribute: String) {
            switch attribute {
            case "instant": self = .instant
            case "dissolve": self = .dissolve
            case "slide-left": self = .slideLeft
            case "slide-right": self = .slideRight
            case "slide-up": self = .slideUp
            case "slide-down": self = .slideDown
            case "push-left": self = .pushLeft
            case "push-right": self = .pushRight
            default: return nil
            }
        }
    }

    var trigger: Trigger
    var action: Action
    var transition: Transition
    var duration: Int
    var overlay: PrototypeOverlaySettings?

    static let defaultDuration = 300

    static func parse(info: BlitzDocument.ElementInfo) -> [PrototypeInteraction] {
        var parsed: [PrototypeInteraction] = []
        if info.protoOn != nil || info.protoAction != nil,
           let single = parseOne(
               on: info.protoOn,
               action: info.protoAction,
               transition: info.protoTransition,
               duration: info.protoDuration,
               overlayPosition: info.protoOverlayPosition,
               overlayOffset: info.protoOverlayOffset,
               overlayCloseOutside: info.protoOverlayCloseOutside,
               overlayBackdrop: info.protoOverlayBackdrop
           ) {
            parsed.append(single)
        }
        parsed.append(contentsOf: parseJSON(info.protoInteractions, already: parsed.count))
        return parsed
    }

    private static func parseJSON(_ raw: String?, already: Int) -> [PrototypeInteraction] {
        guard already < 20, let raw, let data = raw.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) else { return [] }
        let entries: [Any]
        if let array = object as? [Any] {
            entries = array
        } else if object is [String: Any] {
            entries = [object]
        } else {
            return []
        }
        var parsed: [PrototypeInteraction] = []
        for entry in entries {
            if parsed.count + already >= 20 { break }
            guard let dictionary = entry as? [String: Any],
                  let interaction = parseOne(
                      on: dictionary["on"],
                      action: dictionary["action"],
                      transition: dictionary["transition"],
                      duration: dictionary["duration"],
                      overlayPosition: dictionary["position"],
                      overlayOffset: dictionary["offset"],
                      overlayCloseOutside: dictionary["closeOutside"],
                      overlayBackdrop: dictionary["backdrop"]
                  ) else { continue }
            parsed.append(interaction)
        }
        return parsed
    }

    private static func parseOne(
        on: Any?,
        action: Any?,
        transition: Any?,
        duration: Any?,
        overlayPosition: Any?,
        overlayOffset: Any?,
        overlayCloseOutside: Any?,
        overlayBackdrop: Any?
    ) -> PrototypeInteraction? {
        guard let triggerText = string(on), let actionText = string(action) else { return nil }
        let trigger: Trigger
        if triggerText == "click" || triggerText == "hover" || triggerText == "press" {
            trigger = triggerText == "click" ? .click : triggerText == "hover" ? .hover : .press
        } else if triggerText.hasPrefix("delay:") {
            let value = String(triggerText.dropFirst("delay:".count))
            guard isDigits(value, maxDigits: 7), let milliseconds = Int(value) else { return nil }
            trigger = .delay(min(milliseconds, 600000))
        } else if triggerText.hasPrefix("key:") {
            var key = String(triggerText.dropFirst("key:".count))
            guard (1...32).contains(key.count) else { return nil }
            if key == "Space" { key = " " }
            trigger = .key(key)
        } else {
            return nil
        }

        let action: Action
        var overlay: PrototypeOverlaySettings?
        if actionText == "back" {
            action = .back
        } else if actionText == "close-overlay" {
            action = .closeOverlay
        } else if let match = prefixedAction(actionText, verbs: ["navigate", "overlay", "swap-overlay"]), isFrameTarget(match.target) {
            switch match.verb {
            case "navigate":
                action = .navigate(match.target)
            case "overlay":
                action = .overlay(match.target)
                overlay = parseOverlay(position: overlayPosition, offset: overlayOffset, closeOutside: overlayCloseOutside, backdrop: overlayBackdrop)
            default:
                action = .swapOverlay(match.target)
                overlay = parseOverlay(position: overlayPosition, offset: overlayOffset, closeOutside: overlayCloseOutside, backdrop: overlayBackdrop)
            }
        } else if let target = actionText.stripPrefix("scroll-to:"), (1...300).contains(target.count) {
            let trimmed = target.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return nil }
            action = .scrollTo(trimmed)
        } else if let target = actionText.stripPrefix("url:"), (1...2000).contains(target.count) {
            let trimmed = target.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let url = URL(string: trimmed), let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return nil }
            action = .url(url.absoluteString)
        } else {
            return nil
        }

        var parsedTransition: Transition = .instant
        if let text = string(transition), let mapped = Transition(attribute: text) {
            parsedTransition = mapped
        }
        var parsedDuration = defaultDuration
        if let text = string(duration), isDigits(text, maxDigits: 7), let milliseconds = Int(text) {
            parsedDuration = min(milliseconds, 5000)
        }
        return PrototypeInteraction(trigger: trigger, action: action, transition: parsedTransition, duration: parsedDuration, overlay: overlay)
    }

    private static func parseOverlay(position: Any?, offset: Any?, closeOutside: Any?, backdrop: Any?) -> PrototypeOverlaySettings {
        let parsedPosition = string(position).flatMap { PrototypeOverlaySettings.Position(attribute: $0) } ?? .center
        var offsetX = 0.0
        var offsetY = 0.0
        if parsedPosition == .anchor, let pair = offsetPair(offset) {
            offsetX = pair.x
            offsetY = pair.y
        }
        return PrototypeOverlaySettings(
            position: parsedPosition,
            offsetX: offsetX,
            offsetY: offsetY,
            closeOutside: flag(closeOutside) ?? true,
            backdrop: flag(backdrop)
        )
    }

    private static func string(_ value: Any?) -> String? {
        if let text = value as? String {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        }
        if let number = value as? NSNumber { return number.stringValue }
        return nil
    }

    private static func flag(_ value: Any?) -> Bool? {
        if let boolean = value as? Bool { return boolean }
        guard let text = value as? String else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || trimmed == "true" { return true }
        if trimmed == "false" { return false }
        return nil
    }

    private static func offsetPair(_ value: Any?) -> (x: Double, y: Double)? {
        if let array = value as? [Any], array.count == 2,
           let x = coordinate(array[0]), let y = coordinate(array[1]) {
            return (x, y)
        }
        if let dictionary = value as? [String: Any],
           let x = coordinate(dictionary["x"]), let y = coordinate(dictionary["y"]) {
            return (x, y)
        }
        if let text = value as? String {
            let parts = text.split(separator: ",", omittingEmptySubsequences: false)
            if parts.count == 2, let x = coordinate(String(parts[0])), let y = coordinate(String(parts[1])) {
                return (x, y)
            }
        }
        return nil
    }

    private static func coordinate(_ value: Any?) -> Double? {
        let number: Double?
        if let value = value as? NSNumber {
            number = value.doubleValue
        } else if let text = value as? String {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            number = trimmed.isEmpty ? nil : Double(trimmed)
        } else {
            number = nil
        }
        guard let number, number.isFinite else { return nil }
        return min(10000, max(-10000, number)).rounded()
    }

    private static func isDigits(_ value: String, maxDigits: Int) -> Bool {
        !value.isEmpty && value.count <= maxDigits && value.allSatisfy { $0.isASCII && $0.isNumber }
    }

    private static func prefixedAction(_ value: String, verbs: [String]) -> (verb: String, target: String)? {
        for verb in verbs {
            if let target = value.stripPrefix(verb + ":") { return (verb: verb, target: target) }
        }
        return nil
    }

    private static func isFrameTarget(_ value: String) -> Bool {
        (1...64).contains(value.count) && value.allSatisfy { character in
            character == "-" || character == "_" || (character.isASCII && (character.isLetter || character.isNumber))
        }
    }
}

private extension String {
    func stripPrefix(_ prefix: String) -> String? {
        hasPrefix(prefix) ? String(dropFirst(prefix.count)) : nil
    }
}

/// One interaction fired by a screen: the interaction, the triggering element's
/// document rect when one was hit, and whether it came from a held press whose
/// release may revert it.
struct PrototypeActivation {
    let interaction: PrototypeInteraction
    let triggerRect: CGRect?
    let press: Bool
}

enum PrototypeScaling: String, CaseIterable {
    case auto
    case actual
    case responsive
    case fitWidth = "fit-width"
    case fit
    case fill

    var label: String {
        switch self {
        case .auto: return "Auto"
        case .actual: return "Actual size"
        case .responsive: return "Responsive"
        case .fitWidth: return "Fit width"
        case .fit: return "Fit"
        case .fill: return "Fill"
        }
    }
}

/// A screen's document size and drawn scale, matching the web player's scaling
/// modes. Auto fits ordinary screens whole and never enlarges; pages taller
/// than a 20:9 phone fit to width and scroll when they need to.
struct PrototypeScreenLayout {
    let scale: CGFloat
    let documentSize: CGSize
    let contentSize: CGSize
    let scrolls: Bool

    static func make(design: CGSize, viewport: CGSize, scaling: PrototypeScaling) -> PrototypeScreenLayout {
        guard design.width > 0, design.height > 0, viewport.width > 0, viewport.height > 0 else {
            return PrototypeScreenLayout(scale: 1, documentSize: design, contentSize: design, scrolls: false)
        }
        let scale: CGFloat
        let documentSize: CGSize
        let scrolls: Bool
        switch scaling {
        case .actual:
            scale = 1
            documentSize = design
            scrolls = true
        case .responsive:
            scale = 1
            documentSize = CGSize(width: max(1, viewport.width), height: max(1, viewport.height))
            scrolls = true
        case .fitWidth:
            scale = viewport.width / design.width
            documentSize = design
            scrolls = true
        case .fill:
            scale = max(viewport.width / design.width, viewport.height / design.height)
            documentSize = design
            scrolls = false
        case .fit:
            scale = min(1, min(viewport.width / design.width, viewport.height / design.height))
            documentSize = design
            scrolls = false
        case .auto:
            var autoScale = min(1, min(viewport.width / design.width, viewport.height / design.height))
            var autoScrolls = false
            if design.height / design.width > 20.0 / 9.0 {
                let widthScale = min(1, viewport.width / design.width)
                if design.height * widthScale > viewport.height {
                    autoScale = widthScale
                    autoScrolls = true
                }
            }
            scale = autoScale
            documentSize = design
            scrolls = autoScrolls
        }
        return PrototypeScreenLayout(
            scale: scale,
            documentSize: documentSize,
            contentSize: CGSize(width: documentSize.width * scale, height: documentSize.height * scale),
            scrolls: scrolls
        )
    }

    func origin(in bounds: CGSize) -> CGPoint {
        let x = (bounds.width - contentSize.width) / 2
        let y = (bounds.height - contentSize.height) / 2
        return CGPoint(
            x: scrolls ? max(0, x) : x,
            y: scrolls ? max(0, y) : y
        )
    }
}

/// A frame rendered by Blitz for prototype playback. The view owns one document,
/// paints its scrollable document area at the density appropriate to its drawn
/// scale, and resolves taps, presses and pointer hovers through Blitz's element
/// hit-test chain. Passive delay/key triggers only run while this screen is on
/// top, and read CSS visibility when they fire.
struct PrototypeFrameSurface: UIViewRepresentable {
    let frame: DesignFrame
    let baseURL: URL
    let documentSize: CGSize
    let scale: CGFloat
    let scrolls: Bool
    let active: Bool
    let initialOffset: CGPoint?
    let closesOverlayOnEscape: Bool
    let onInteraction: (PrototypeActivation) -> Void
    let onRelease: () -> Void
    let onEscape: () -> Void
    let onScroll: ((CGPoint) -> Void)?

    func makeUIView(context: Context) -> PrototypeFrameView {
        PrototypeFrameView(frame: frame, baseURL: baseURL, documentSize: documentSize, scale: scale, scrolls: scrolls, active: active, initialOffset: initialOffset, closesOverlayOnEscape: closesOverlayOnEscape, onInteraction: onInteraction, onRelease: onRelease, onEscape: onEscape, onScroll: onScroll)
    }

    func updateUIView(_ view: PrototypeFrameView, context: Context) {
        view.configure(frame: frame, baseURL: baseURL, documentSize: documentSize, scale: scale, scrolls: scrolls, active: active, initialOffset: initialOffset, closesOverlayOnEscape: closesOverlayOnEscape, onInteraction: onInteraction, onRelease: onRelease, onEscape: onEscape, onScroll: onScroll)
    }

    static func dismantleUIView(_ view: PrototypeFrameView, coordinator: ()) {
        view.cancel()
    }
}

private struct PrototypeScannedTrigger {
    let interaction: PrototypeInteraction
    let node: UInt64
    let rect: CGRect?
}

private struct PrototypeKeyBinding {
    let input: String
    let modifiers: UIKeyModifierFlags
    var triggers: [PrototypeScannedTrigger]
}

@MainActor
final class PrototypeFrameView: UIView {
    private let scrollView = UIScrollView()
    private let contentView = UIView()
    private let bitmap = CALayer()
    private var tapGesture: UITapGestureRecognizer!
    private var pressGesture: UILongPressGestureRecognizer!
    private var document: BlitzDocument?
    private var frameID = ""
    private var html = ""
    private var designSize = CGSize.zero
    /// The scrollable document area actually painted. In responsive mode the
    /// engine viewport stays the player-sized `designSize` while this can be
    /// taller, matching a browser document's scroll height.
    private var paintedSize = CGSize.zero
    private var drawScale: CGFloat = 1
    private var layoutScrolls = false
    private var active = true
    private var initialContentOffset: CGPoint?
    private var serverOrigin: URL?
    private var closesOverlayOnEscape = false
    private var onInteraction: (PrototypeActivation) -> Void
    private var onRelease: () -> Void
    private var onEscape: () -> Void = {}
    private var onScroll: ((CGPoint) -> Void)?
    private var generation = 0
    private var rendering = false
    private var dirty = true
    private var renderWork: DispatchWorkItem?
    private var delayWork: [DispatchWorkItem] = []
    private var delaysScheduled = false
    private var keyBindings: [PrototypeKeyBinding] = []
    private var hoverElement: UInt64?
    private var pressHitPending = false
    private var pressReleasePending = false
    private var pressActionActive = false
    private var animationLink: CADisplayLink?
    private var animationEpoch: CFTimeInterval?
    private var animationTime: Double = 0
    private var animating = false

    init(
        frame: DesignFrame,
        baseURL: URL,
        documentSize: CGSize,
        scale: CGFloat,
        scrolls: Bool,
        active: Bool,
        initialOffset: CGPoint?,
        closesOverlayOnEscape: Bool,
        onInteraction: @escaping (PrototypeActivation) -> Void,
        onRelease: @escaping () -> Void,
        onEscape: @escaping () -> Void,
        onScroll: ((CGPoint) -> Void)?
    ) {
        self.onInteraction = onInteraction
        self.onRelease = onRelease
        self.onEscape = onEscape
        self.onScroll = onScroll
        self.closesOverlayOnEscape = closesOverlayOnEscape
        self.drawScale = scale
        self.layoutScrolls = scrolls
        self.active = active
        self.initialContentOffset = initialOffset
        super.init(frame: .zero)
        backgroundColor = .black
        scrollView.showsHorizontalScrollIndicator = false
        scrollView.showsVerticalScrollIndicator = false
        scrollView.bounces = true
        scrollView.alwaysBounceVertical = false
        scrollView.delegate = self
        addSubview(scrollView)
        scrollView.addSubview(contentView)
        bitmap.contentsGravity = .resize
        bitmap.contentsScale = UIScreen.main.scale
        bitmap.magnificationFilter = .linear
        bitmap.minificationFilter = .trilinear
        contentView.layer.addSublayer(bitmap)
        tapGesture = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        addGestureRecognizer(tapGesture)
        pressGesture = UILongPressGestureRecognizer(target: self, action: #selector(pressed(_:)))
        pressGesture.minimumPressDuration = 0
        pressGesture.cancelsTouchesInView = false
        pressGesture.delegate = self
        addGestureRecognizer(pressGesture)
        let hover = UIHoverGestureRecognizer(target: self, action: #selector(hovered(_:)))
        addGestureRecognizer(hover)
        configure(frame: frame, baseURL: baseURL, documentSize: documentSize, scale: scale, scrolls: scrolls, active: active, initialOffset: initialOffset, closesOverlayOnEscape: closesOverlayOnEscape, onInteraction: onInteraction, onRelease: onRelease, onEscape: onEscape, onScroll: onScroll)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var canBecomeFirstResponder: Bool { true }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil else { return }
        DispatchQueue.main.async { [weak self] in
            _ = self?.becomeFirstResponder()
        }
    }

    override var keyCommands: [UIKeyCommand]? {
        var commands = keyBindings
            .filter { $0.input != UIKeyCommand.inputEscape || $0.modifiers != [] }
            .map { binding in
                UIKeyCommand(input: binding.input, modifierFlags: binding.modifiers, action: #selector(keyCommand(_:)))
            }
        commands.append(UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(escapeCommand)))
        return commands
    }

    @objc private func keyCommand(_ command: UIKeyCommand) {
        guard let input = command.input,
              let binding = keyBindings.first(where: { $0.input == input && $0.modifiers == command.modifierFlags }),
              !binding.triggers.isEmpty else { return }
        performFirstVisibleKey(binding.triggers)
    }

    /// Escape first closes an overlay. On the base screen the design's visible
    /// key:Escape interaction takes it; only an unhandled Escape leaves play.
    @objc private func escapeCommand(_: UIKeyCommand) {
        if closesOverlayOnEscape {
            onEscape()
            return
        }
        guard let binding = keyBindings.first(where: { $0.input == UIKeyCommand.inputEscape && $0.modifiers == [] }),
              !binding.triggers.isEmpty else {
            onEscape()
            return
        }
        performFirstVisibleKey(binding.triggers, fallback: onEscape)
    }

    /// The UIKit key input and modifiers for a web `KeyboardEvent.key` name.
    /// Named keys use their control characters where UIKit has no named
    /// constant; upper-case letters keep Shift significant as the web's exact
    /// key comparison does.
    private func keyboardBinding(for key: String) -> (input: String, modifiers: UIKeyModifierFlags)? {
        switch key {
        case "ArrowUp": return (UIKeyCommand.inputUpArrow, [])
        case "ArrowDown": return (UIKeyCommand.inputDownArrow, [])
        case "ArrowLeft": return (UIKeyCommand.inputLeftArrow, [])
        case "ArrowRight": return (UIKeyCommand.inputRightArrow, [])
        case "Escape": return (UIKeyCommand.inputEscape, [])
        case "Enter": return ("\r", [])
        case "Tab": return ("\t", [])
        case "Backspace": return ("\u{8}", [])
        case "Delete": return ("\u{7f}", [])
        case " ": return (" ", [])
        default:
            guard key.count == 1 else { return nil }
            let lower = key.lowercased()
            if key != lower, key.uppercased() == key, lower.rangeOfCharacter(from: .letters) != nil {
                return (lower, .shift)
            }
            return (key, [])
        }
    }

    func configure(
        frame: DesignFrame,
        baseURL: URL,
        documentSize: CGSize,
        scale: CGFloat,
        scrolls: Bool,
        active: Bool,
        initialOffset: CGPoint?,
        closesOverlayOnEscape: Bool,
        onInteraction: @escaping (PrototypeActivation) -> Void,
        onRelease: @escaping () -> Void,
        onEscape: @escaping () -> Void,
        onScroll: ((CGPoint) -> Void)?
    ) {
        self.onInteraction = onInteraction
        self.onRelease = onRelease
        self.onEscape = onEscape
        self.onScroll = onScroll
        self.closesOverlayOnEscape = closesOverlayOnEscape
        serverOrigin = baseURL
        if self.active != active {
            self.active = active
            cancelDelays()
            keyBindings = []
            delaysScheduled = false
            if active {
                scheduleRender()
                if animating { ensureAnimationLoop() }
                DispatchQueue.main.async { [weak self] in
                    _ = self?.becomeFirstResponder()
                }
            } else {
                _ = resignFirstResponder()
                stopAnimationLoop()
            }
        }
        let size = documentSize
        let sizeChanged = designSize != size
        if sizeChanged {
            designSize = size
            paintedSize = size
            setNeedsLayout()
        }
        let scaleChanged = abs(drawScale - scale) > 0.001
        drawScale = scale
        layoutScrolls = scrolls
        setNeedsLayout()
        guard frame.id != frameID || frame.html != html || scaleChanged || sizeChanged else { return }
        if scaleChanged || sizeChanged { scrollView.contentOffset = .zero }
        frameID = frame.id
        html = frame.html
        bitmap.contents = nil
        cancelDelays()
        delaysScheduled = false
        keyBindings = []
        prepareDocument()
    }

    func cancel() {
        generation += 1
        renderWork?.cancel()
        cancelDelays()
        stopAnimationLoop()
        let old = document
        document = nil
        if let old {
            BlitzDocument.queue.async { _ = old }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        scrollView.frame = bounds
        guard designSize.width > 0, designSize.height > 0, bounds.width > 0, bounds.height > 0 else {
            bitmap.frame = .zero
            contentView.frame = .zero
            return
        }
        let documentSize = paintedSize.width > 0 && paintedSize.height > 0 ? paintedSize : designSize
        let contentSize = CGSize(width: documentSize.width * drawScale, height: documentSize.height * drawScale)
        let centredX = (bounds.width - contentSize.width) / 2
        let centredY = (bounds.height - contentSize.height) / 2
        let x = layoutScrolls ? max(0, centredX) : centredX
        let y = layoutScrolls ? max(0, centredY) : centredY
        contentView.frame = CGRect(x: x, y: y, width: contentSize.width, height: contentSize.height)
        bitmap.frame = CGRect(x: 0, y: 0, width: contentSize.width, height: contentSize.height)
        scrollView.contentSize = CGSize(width: max(bounds.width, x + contentSize.width), height: max(bounds.height, y + contentSize.height))
        scrollView.isScrollEnabled = layoutScrolls && (contentSize.width > bounds.width + 0.5 || contentSize.height > bounds.height + 0.5)
        if let initialContentOffset {
            let maxX = max(0, scrollView.contentSize.width - bounds.width)
            let maxY = max(0, scrollView.contentSize.height - bounds.height)
            scrollView.contentOffset = CGPoint(x: min(maxX, max(0, initialContentOffset.x)), y: min(maxY, max(0, initialContentOffset.y)))
            self.initialContentOffset = nil
        }
    }

    private func prepareDocument() {
        generation += 1
        stopAnimationLoop()
        animationEpoch = nil
        animationTime = 0
        animating = false
        let expected = generation
        guard let baseURL = serverOrigin, designSize.width > 0, designSize.height > 0 else { return }
        let html = self.html
        let size = designSize
        let displayScale = max(drawScale, 0.01)
        // Playback cannot zoom a screen after it is laid out, so bitmap density
        // follows the scale it is drawn at. Very large frames still stay within
        // a side/pixel budget instead of allocating an unbounded bitmap.
        let outputScale = max(0.25, UIScreen.main.scale * displayScale)
        let sideCap = 4096 / max(max(size.width, size.height), 1)
        let areaCap = (10_000_000 / max(size.width * size.height, 1)).squareRoot()
        let density = Float(min(min(outputScale, 2), min(sideCap, areaCap)))
        BlitzDocument.queue.async { [weak self] in
            let document = BlitzDocument(html: html, baseURL: baseURL, width: size.width, height: size.height, scale: density, transparent: false)
            DispatchQueue.main.async {
                guard let self else {
                    BlitzDocument.queue.async { _ = document }
                    return
                }
                guard expected == self.generation else {
                    BlitzDocument.queue.async { _ = document }
                    return
                }
                let old = self.document
                self.document = document
                if let old {
                    BlitzDocument.queue.async { _ = old }
                }
                self.scheduleRender()
                // Fonts and images often finish just after the first resolve.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                    self?.scheduleRender()
                }
            }
        }
    }

    private func scheduleRender() {
        renderWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            self?.renderNow()
        }
        renderWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.04, execute: work)
    }

    private func renderNow(measureOverflow: Bool = true) {
        guard let document else { return }
        guard !rendering else {
            dirty = true
            return
        }
        rendering = true
        dirty = false
        let expected = generation
        let scanPassive = active && !delaysScheduled
        let viewportSize = designSize
        let currentPaintSize = paintedSize.width > 0 && paintedSize.height > 0 ? paintedSize : viewportSize
        let measureOverflow = measureOverflow && layoutScrolls
        let time = animationTime
        BlitzDocument.queue.async { [weak self] in
            // Keep the CSS viewport at the player size while measuring the
            // document's scrollable overflow. Painting that overflow as one
            // region is what lets responsive pages scroll beyond 100vh here.
            var paintSize = measureOverflow ? viewportSize : currentPaintSize
            if measureOverflow, let contentSize = document.contentSize(time: time) {
                paintSize = CGSize(
                    width: max(viewportSize.width, contentSize.width),
                    height: max(viewportSize.height, contentSize.height)
                )
            }
            let densityCap = min(
                4096 / max(max(paintSize.width, paintSize.height), 1),
                (10_000_000 / max(paintSize.width * paintSize.height, 1)).squareRoot()
            )
            let density = max(0.05, min(CGFloat(document.scale), densityCap))
            let image = document.render(region: CGRect(origin: .zero, size: paintSize), density: density, time: time)
            let loading = document.isLoading
            let stillAnimating = document.isAnimating
            let triggers = scanPassive ? Self.scanPassiveTriggers(in: document) : []
            DispatchQueue.main.async {
                guard let self else { return }
                self.rendering = false
                guard expected == self.generation else { return }
                if self.paintedSize != paintSize {
                    self.paintedSize = paintSize
                    self.setNeedsLayout()
                }
                if let image {
                    CATransaction.begin()
                    CATransaction.setDisableActions(true)
                    self.bitmap.contents = image
                    CATransaction.commit()
                }
                self.animating = stillAnimating
                if stillAnimating, self.active {
                    self.ensureAnimationLoop()
                } else {
                    self.stopAnimationLoop()
                }
                if scanPassive {
                    self.delaysScheduled = true
                    self.keyBindings = []
                    for trigger in triggers {
                        if case .key(let key) = trigger.interaction.trigger,
                           let keyBinding = self.keyboardBinding(for: key) {
                            if let index = self.keyBindings.firstIndex(where: { $0.input == keyBinding.input && $0.modifiers == keyBinding.modifiers }) {
                                self.keyBindings[index].triggers.append(trigger)
                            } else {
                                self.keyBindings.append(PrototypeKeyBinding(input: keyBinding.input, modifiers: keyBinding.modifiers, triggers: [trigger]))
                            }
                        }
                    }
                    self.scheduleDelays(triggers, expected: expected)
                }
                if loading || self.dirty {
                    self.scheduleRender()
                }
            }
        }
    }

    private func ensureAnimationLoop() {
        guard animationLink == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(animationTick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 10, maximum: 60, preferred: 60)
        link.add(to: .main, forMode: .common)
        animationLink = link
    }

    private func stopAnimationLoop() {
        animationLink?.invalidate()
        animationLink = nil
    }

    @objc private func animationTick(_: CADisplayLink) {
        guard active, window != nil else { return }
        if animationEpoch == nil { animationEpoch = CACurrentMediaTime() }
        if let animationEpoch {
            animationTime = CACurrentMediaTime() - animationEpoch
        }
        renderNow(measureOverflow: false)
    }

    nonisolated private static func scanPassiveTriggers(in document: BlitzDocument) -> [PrototypeScannedTrigger] {
        var triggers: [PrototypeScannedTrigger] = []
        for node in document.elements(matching: "[data-doop-on],[data-doop-interactions]") {
            guard let info = document.info(for: node) else { continue }
            for interaction in PrototypeInteraction.parse(info: info) {
                switch interaction.trigger {
                case .delay, .key:
                    triggers.append(PrototypeScannedTrigger(interaction: interaction, node: node, rect: info.frameRect))
                default:
                    break
                }
            }
        }
        return triggers
    }

    private func scheduleDelays(_ triggers: [PrototypeScannedTrigger], expected: Int) {
        cancelDelays()
        for trigger in triggers {
            guard case .delay(let milliseconds) = trigger.interaction.trigger else { continue }
            let work = DispatchWorkItem { [weak self] in
                guard let self, expected == self.generation, self.active else { return }
                self.performPassiveIfVisible(trigger, expected: expected)
            }
            delayWork.append(work)
            DispatchQueue.main.asyncAfter(deadline: .now() + Double(milliseconds) / 1000, execute: work)
        }
    }

    /// Passive triggers read visibility when they fire, not when they were
    /// scanned: an element whose CSS reveals it before the deadline still
    /// fires, and one hidden meanwhile does not.
    private func performPassiveIfVisible(_ trigger: PrototypeScannedTrigger, expected: Int) {
        guard let document else { return }
        BlitzDocument.queue.async { [weak self] in
            guard let info = document.info(for: trigger.node), info.visible ?? true else { return }
            let rect = info.frameRect ?? trigger.rect
            DispatchQueue.main.async {
                guard let self, expected == self.generation, self.active else { return }
                self.perform(trigger.interaction, rect: rect, press: false)
            }
        }
    }

    /// Keys scan candidates in document order and the first visible one takes
    /// the key, as the web runtime does.
    private func performFirstVisibleKey(_ triggers: [PrototypeScannedTrigger], fallback: (() -> Void)? = nil) {
        guard let document else {
            fallback?()
            return
        }
        let expected = generation
        BlitzDocument.queue.async { [weak self] in
            var chosen: (PrototypeScannedTrigger, CGRect?)?
            for trigger in triggers {
                guard let info = document.info(for: trigger.node), info.visible ?? true else { continue }
                chosen = (trigger, info.frameRect ?? trigger.rect)
                break
            }
            DispatchQueue.main.async {
                guard let self, expected == self.generation, self.active else { return }
                guard let chosen else {
                    fallback?()
                    return
                }
                self.perform(chosen.0.interaction, rect: chosen.1, press: false)
            }
        }
    }

    private func cancelDelays() {
        delayWork.forEach { $0.cancel() }
        delayWork = []
    }

    private func perform(_ interaction: PrototypeInteraction, rect: CGRect?, press: Bool) {
        if case .scrollTo(let selector) = interaction.action {
            scrollTo(selector, animated: interaction.transition != .instant)
        } else {
            onInteraction(PrototypeActivation(interaction: interaction, triggerRect: rect, press: press))
        }
    }

    private func scrollTo(_ selector: String, animated: Bool) {
        guard let document else { return }
        let expected = generation
        BlitzDocument.queue.async { [weak self] in
            guard let node = document.element(matching: selector), let info = document.info(for: node), let rect = info.frameRect else { return }
            DispatchQueue.main.async {
                guard let self, expected == self.generation else { return }
                let contentX = self.contentView.frame.minX + rect.minX * self.drawScale
                let contentY = self.contentView.frame.minY + rect.minY * self.drawScale
                let maxX = max(0, self.scrollView.contentSize.width - self.scrollView.bounds.width)
                let maxY = max(0, self.scrollView.contentSize.height - self.scrollView.bounds.height)
                self.scrollView.setContentOffset(CGPoint(x: min(maxX, max(0, contentX)), y: min(maxY, max(0, contentY))), animated: animated)
            }
        }
    }

    private func hit(_ point: CGPoint, trigger: PrototypeInteraction.Trigger, completion: @escaping (PrototypeInteraction?, CGRect?, UInt64?) -> Void) {
        guard designSize.width > 0, designSize.height > 0, let document else {
            completion(nil, nil, nil)
            return
        }
        let contentPoint = convert(point, to: contentView)
        let designPoint = CGPoint(x: contentPoint.x / drawScale, y: contentPoint.y / drawScale)
        let hitSize = paintedSize.width > 0 && paintedSize.height > 0 ? paintedSize : designSize
        guard drawScale > 0, designPoint.x >= 0, designPoint.y >= 0, designPoint.x <= hitSize.width, designPoint.y <= hitSize.height else {
            completion(nil, nil, nil)
            return
        }
        let expected = generation
        BlitzDocument.queue.async { [weak self] in
            var node = document.element(at: designPoint)
            var found: PrototypeInteraction?
            var foundRect: CGRect?
            var foundNode: UInt64?
            while let current = node {
                if let info = document.info(for: current),
                   let interaction = PrototypeInteraction.parse(info: info).first(where: { $0.trigger == trigger }) {
                    found = interaction
                    foundRect = info.frameRect
                    foundNode = current
                    break
                }
                node = document.parent(of: current)
            }
            DispatchQueue.main.async {
                guard let self, expected == self.generation else {
                    completion(nil, nil, nil)
                    return
                }
                completion(found, foundRect, foundNode)
            }
        }
    }

    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        guard gesture.state == .ended else { return }
        let location = gesture.location(in: self)
        hit(location, trigger: .click) { [weak self] interaction, rect, _ in
            guard let self, let interaction else { return }
            self.perform(interaction, rect: rect, press: false)
        }
    }

    @objc private func pressed(_ gesture: UILongPressGestureRecognizer) {
        switch gesture.state {
        case .began:
            let point = gesture.location(in: self)
            pressHitPending = true
            pressReleasePending = false
            pressActionActive = false
            hit(point, trigger: .press) { [weak self] interaction, rect, _ in
                guard let self else { return }
                self.pressHitPending = false
                if let interaction {
                    self.pressActionActive = true
                    self.perform(interaction, rect: rect, press: true)
                }
                if self.pressReleasePending {
                    self.pressReleasePending = false
                    if self.pressActionActive { self.onRelease() }
                    self.pressActionActive = false
                }
            }
        case .ended, .cancelled, .failed:
            if pressHitPending {
                pressReleasePending = true
            } else if pressActionActive {
                pressActionActive = false
                onRelease()
            }
        default:
            break
        }
    }

    @objc private func hovered(_ gesture: UIHoverGestureRecognizer) {
        switch gesture.state {
        case .began, .changed:
            let location = gesture.location(in: self)
            hit(location, trigger: .hover) { [weak self] interaction, rect, node in
                guard let self else { return }
                guard let interaction, let node else {
                    self.hoverElement = nil
                    return
                }
                guard self.hoverElement != node else { return }
                self.hoverElement = node
                self.perform(interaction, rect: rect, press: false)
            }
        case .ended, .cancelled, .failed:
            hoverElement = nil
        default:
            break
        }
    }
}

extension PrototypeFrameView: UIGestureRecognizerDelegate {
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        // Press fires on touch-down like the web's pointerdown; it must not
        // suppress the click gesture or the scroll pan that may complete later.
        gestureRecognizer === pressGesture || otherGestureRecognizer === pressGesture
    }
}

extension PrototypeFrameView: UIScrollViewDelegate {
    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        onScroll?(scrollView.contentOffset)
    }
}

private struct PrototypeEntry {
    let key = UUID()
    var frameID: String
    var transition: PrototypeInteraction.Transition = .instant
    var duration: Int = 0
    var overlay: PrototypeOverlaySettings?
    var anchorDesignPoint: CGPoint?
    var scrollOffset: CGPoint?
}

private struct PrototypePressRevert {
    enum Kind {
        case overlay
        case navigate
    }
    var kind: Kind
    var key: UUID
}

/// The native prototype player. Unlike the web player it does not execute frame
/// scripts: Blitz paints the current frame, and input hit-tests interaction
/// attributes in that document. Navigation, overlays, press reversal, delays,
/// hardware-keyboard triggers, scrolling and external URLs run natively;
/// script-driven dynamic content remains outside Blitz's rendering model.
struct PrototypePlayerView: View {
    @ObservedObject var model: CanvasModel
    let startFrameID: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var stack: [PrototypeEntry]
    @State private var overlays: [PrototypeEntry] = []
    @State private var activeTransition: PrototypeInteraction.Transition = .instant
    @State private var reversingTransition = false
    @State private var notice: String?
    /// HTML fetched on demand for a flow screen outside the canvas's resident
    /// frame-view window. The canvas keeps geometry for every frame but evicts
    /// most documents, so the player cannot rely on `hasPreview` alone.
    @State private var loadedHTML: [String: String] = [:]
    @State private var loadingFrames: Set<String> = []
    @State private var pressRevert: PrototypePressRevert?
    @State private var baseScrollOffset: CGPoint = .zero
    @State private var scaling: PrototypeScaling = .auto

    init(model: CanvasModel, startFrameID: String) {
        self.model = model
        self.startFrameID = startFrameID
        _stack = State(initialValue: [PrototypeEntry(frameID: startFrameID)])
    }

    private var currentEntry: PrototypeEntry {
        stack.last ?? PrototypeEntry(frameID: startFrameID)
    }

    private func frame(_ id: String) -> DesignFrame? {
        model.canvas?.frames.first { $0.id == id }
    }

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                Color.black.ignoresSafeArea()
                baseLayer(in: geometry.size)
                overlayLayers(in: geometry.size)
                chrome
                pager
                if let notice {
                    Text(notice)
                        .font(.callout)
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(.black.opacity(0.72), in: Capsule())
                        .padding(.bottom, 28)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                        .transition(.opacity)
                }
            }
        }
        .background(Color.black)
        .ignoresSafeArea()
        .statusBarHidden(true)
        .task(id: currentEntry.frameID) {
            await loadFrame(currentEntry.frameID)
        }
    }

    @ViewBuilder
    private func baseLayer(in size: CGSize) -> some View {
        if let frame = currentFrame {
            if frame.hasPreview {
                let layout = PrototypeScreenLayout.make(design: designSize(of: frame), viewport: size, scaling: scaling)
                PrototypeFrameSurface(
                    frame: frame,
                    baseURL: model.client.server.origin,
                    documentSize: layout.documentSize,
                    scale: layout.scale,
                    scrolls: layout.scrolls,
                    active: overlays.isEmpty,
                    initialOffset: currentEntry.scrollOffset,
                    closesOverlayOnEscape: !overlays.isEmpty,
                    onInteraction: { activation in
                        perform(activation, source: currentEntry, stageSize: size)
                    },
                    onRelease: releasePress,
                    onEscape: escapePressed,
                    onScroll: { offset in baseScrollOffset = offset }
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .id(currentEntry.key)
                .transition(activeTransition.playerTransition(reversed: reversingTransition))
            } else {
                ProgressView()
                    .tint(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        } else {
            missingFrame
        }
    }

    @ViewBuilder
    private func overlayLayers(in size: CGSize) -> some View {
        ForEach(overlays, id: \.key) { entry in
            overlayLayer(entry, in: size)
        }
    }

    @ViewBuilder
    private func overlayLayer(_ entry: PrototypeEntry, in stageSize: CGSize) -> some View {
        if let frame = overlayFrame(entry) {
            let settings = entry.overlay ?? PrototypeOverlaySettings()
            let base = baseBox(in: stageSize)
            let scale = overlayScale(for: frame, settings: settings, baseScale: base.scale, stageSize: stageSize)
            let overlaySize = CGSize(width: CGFloat(frame.width) * scale, height: CGFloat(frame.height) * scale)
            let origin = overlayOrigin(settings: settings, size: overlaySize, base: base, stageSize: stageSize, anchor: entry.anchorDesignPoint, scrollOffset: baseScrollOffset)
            ZStack {
                (settings.backdrop ? Color.black.opacity(0.45) : Color.clear)
                    .contentShape(Rectangle())
                    .onTapGesture {
                        if settings.closeOutside { closeOverlay() }
                    }
                if frame.hasPreview {
                    PrototypeFrameSurface(
                        frame: frame,
                        baseURL: model.client.server.origin,
                        documentSize: designSize(of: frame),
                        scale: scale,
                        scrolls: false,
                        active: overlays.last?.key == entry.key,
                        initialOffset: nil,
                        closesOverlayOnEscape: !overlays.isEmpty,
                        onInteraction: { activation in
                            perform(activation, source: entry, stageSize: stageSize)
                        },
                        onRelease: releasePress,
                        onEscape: escapePressed,
                        onScroll: nil
                    )
                    .frame(width: overlaySize.width, height: overlaySize.height)
                    .position(x: origin.x + overlaySize.width / 2, y: origin.y + overlaySize.height / 2)
                    .shadow(radius: 24)
                    .transition(entry.transition.playerTransition(reversed: false))
                    .id(entry.key)
                } else {
                    ProgressView()
                        .tint(.white)
                        .frame(width: overlaySize.width, height: overlaySize.height)
                        .position(x: origin.x + overlaySize.width / 2, y: origin.y + overlaySize.height / 2)
                }
            }
            .zIndex(5)
        }
    }

    private var currentFrame: DesignFrame? {
        frameWithLoadedHTML(currentEntry.frameID)
    }

    private func overlayFrame(_ entry: PrototypeEntry) -> DesignFrame? {
        frameWithLoadedHTML(entry.frameID)
    }

    private func frameWithLoadedHTML(_ id: String) -> DesignFrame? {
        guard var value = frame(id) else { return nil }
        if !value.hasPreview, let html = loadedHTML[id] {
            value.html = html
        }
        return value
    }

    private func designSize(of frame: DesignFrame) -> CGSize {
        CGSize(width: CGFloat(frame.width), height: CGFloat(frame.height))
    }

    private func baseLayout(in stageSize: CGSize) -> PrototypeScreenLayout {
        guard let frame = currentFrame else {
            return PrototypeScreenLayout(scale: 1, documentSize: .zero, contentSize: .zero, scrolls: false)
        }
        return PrototypeScreenLayout.make(design: designSize(of: frame), viewport: stageSize, scaling: scaling)
    }

    private func baseBox(in stageSize: CGSize) -> (origin: CGPoint, size: CGSize, scale: CGFloat) {
        let layout = baseLayout(in: stageSize)
        return (layout.origin(in: stageSize), layout.contentSize, layout.scale)
    }

    private func overlayScale(for frame: DesignFrame, settings: PrototypeOverlaySettings, baseScale: CGFloat, stageSize: CGSize) -> CGFloat {
        guard frame.width > 0, frame.height > 0 else { return 1 }
        guard settings.position == .center else { return baseScale }
        let fit = min(stageSize.width * 0.94 / CGFloat(frame.width), stageSize.height * 0.94 / CGFloat(frame.height))
        return min(baseScale, fit)
    }

    private func overlayOrigin(
        settings: PrototypeOverlaySettings,
        size: CGSize,
        base: (origin: CGPoint, size: CGSize, scale: CGFloat),
        stageSize: CGSize,
        anchor: CGPoint?,
        scrollOffset: CGPoint = .zero
    ) -> CGPoint {
        switch settings.position {
        case .center:
            return CGPoint(x: (stageSize.width - size.width) / 2, y: (stageSize.height - size.height) / 2)
        case .anchor:
            if let anchor {
                return CGPoint(
                    x: base.origin.x + anchor.x * base.scale - scrollOffset.x,
                    y: base.origin.y + anchor.y * base.scale - scrollOffset.y
                )
            }
            return CGPoint(x: (stageSize.width - size.width) / 2, y: (stageSize.height - size.height) / 2)
        case .topLeft, .topCenter, .topRight, .bottomLeft, .bottomCenter, .bottomRight:
            // Edge positions are relative to the part of the screen in view,
            // not the off-screen length of a scrolling page.
            let left = max(0, base.origin.x)
            let top = max(0, base.origin.y)
            let right = min(stageSize.width, base.origin.x + base.size.width)
            let bottom = min(stageSize.height, base.origin.y + base.size.height)
            let visible = CGRect(x: left, y: top, width: max(0, right - left), height: max(0, bottom - top))
            switch settings.position {
            case .topLeft:
                return visible.origin
            case .topCenter:
                return CGPoint(x: visible.minX + (visible.width - size.width) / 2, y: visible.minY)
            case .topRight:
                return CGPoint(x: visible.maxX - size.width, y: visible.minY)
            case .bottomLeft:
                return CGPoint(x: visible.minX, y: visible.maxY - size.height)
            case .bottomCenter:
                return CGPoint(x: visible.minX + (visible.width - size.width) / 2, y: visible.maxY - size.height)
            case .bottomRight:
                return CGPoint(x: visible.maxX - size.width, y: visible.maxY - size.height)
            default:
                return visible.origin
            }
        }
    }

    private func loadFrame(_ id: String) async {
        guard frame(id) != nil, frame(id)?.hasPreview != true, loadedHTML[id] == nil, !loadingFrames.contains(id) else { return }
        loadingFrames.insert(id)
        do {
            let data = try await model.client.data(FrameViewPage.path(canvas: model.id, ids: [id]), method: "GET")
            let views = try FrameViewPage.decode(data, requested: [id])
            guard !Task.isCancelled else {
                loadingFrames.remove(id)
                return
            }
            if let html = views.first?.html {
                loadedHTML[id] = html
            } else {
                flash("This screen could not be loaded.")
            }
        } catch {
            if !Task.isCancelled { flash("This screen could not be loaded.") }
        }
        loadingFrames.remove(id)
    }

    private var missingFrame: some View {
        VStack(spacing: 16) {
            Image(systemName: "rectangle.slash")
                .font(.largeTitle)
                .foregroundStyle(.secondary)
            Text("This screen is no longer on the canvas.")
                .foregroundStyle(.white)
            Button("Back", action: back)
                .disabled(stack.count < 2 && overlays.isEmpty)
                .buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var pager: some View {
        VStack {
            Spacer()
            if let place = pagerPlace() {
                HStack(spacing: 0) {
                    pagerButton("chevron.left", label: "Previous frame", target: place.prev)
                    Rectangle().fill(.white.opacity(0.15)).frame(width: 1, height: 20)
                    Text("\(place.index) / \(place.total)")
                        .font(.callout.monospacedDigit())
                        .foregroundStyle(.white)
                        .frame(minWidth: 64)
                    Rectangle().fill(.white.opacity(0.15)).frame(width: 1, height: 20)
                    pagerButton("chevron.right", label: "Next frame", target: place.next)
                }
                .frame(height: 40)
                .background(.black.opacity(0.58), in: Capsule())
                .overlay(Capsule().strokeBorder(.white.opacity(0.16)))
                .padding(.bottom, 12)
            }
        }
        .zIndex(20)
    }

    private func pagerButton(_ symbol: String, label: String, target: String?) -> some View {
        Button {
            if let target { navigate(to: target, transition: .instant, duration: 0) }
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 44, height: 40)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(target == nil)
        .opacity(target == nil ? 0.38 : 1)
        .accessibilityLabel(label)
    }

    private func pagerPlace() -> (index: Int, total: Int, prev: String?, next: String?)? {
        guard let canvas = model.canvas, let shown = frame(currentEntry.frameID), shown.hidden != true, !shown.isCanvasElement else { return nil }
        let pageID = canvas.pageID(for: shown)
        let frames = canvas.frames
            .filter { $0.hidden != true && !$0.isCanvasElement && canvas.pageID(for: $0) == pageID }
            .sorted { lhs, rhs in
                if lhs.y != rhs.y { return lhs.y < rhs.y }
                return lhs.x < rhs.x
            }
        guard frames.count > 1, let index = frames.firstIndex(where: { $0.id == currentEntry.frameID }) else { return nil }
        return (index + 1, frames.count, index > 0 ? frames[index - 1].id : nil, index + 1 < frames.count ? frames[index + 1].id : nil)
    }

    private var chrome: some View {
        VStack {
            HStack {
                chromeButton("xmark", label: "Close prototype") { dismiss() }
                Spacer()
                scalingMenu
                chromeButton("chevron.left", label: "Prototype back", disabled: stack.count < 2 && overlays.isEmpty, action: back)
                chromeButton("arrow.clockwise", label: "Restart prototype", action: restart)
            }
            .padding(.horizontal, 14)
            .padding(.top, 12)
            Spacer()
        }
        .zIndex(20)
    }

    private var scalingMenu: some View {
        Menu {
            ForEach(PrototypeScaling.allCases, id: \.self) { mode in
                Button {
                    scaling = mode
                    baseScrollOffset = .zero
                } label: {
                    if mode == scaling {
                        Label(mode.label, systemImage: "checkmark")
                    } else {
                        Text(mode.label)
                    }
                }
            }
        } label: {
            Image(systemName: "arrow.up.left.and.arrow.down.right")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 42, height: 42)
                .background(.black.opacity(0.58), in: Circle())
                .overlay(Circle().strokeBorder(.white.opacity(0.16)))
        }
        .accessibilityLabel("Prototype scaling")
    }

    private func chromeButton(_ symbol: String, label: String, disabled: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 42, height: 42)
                .background(.black.opacity(0.58), in: Circle())
                .overlay(Circle().strokeBorder(.white.opacity(0.16)))
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .opacity(disabled ? 0.38 : 1)
        .accessibilityLabel(label)
    }

    private func isTop(_ entry: PrototypeEntry) -> Bool {
        if let top = overlays.last { return top.key == entry.key }
        return stack.last?.key == entry.key
    }

    private func perform(_ activation: PrototypeActivation, source: PrototypeEntry, stageSize: CGSize) {
        // Covered screens are inert in the web player: an action already in
        // flight when another screen covered theirs must not act over the top.
        guard isTop(source) else { return }
        let interaction = activation.interaction
        var openedKey: UUID?
        var openedKind: PrototypePressRevert.Kind?
        switch interaction.action {
        case .navigate(let target):
            if navigate(to: target, transition: interaction.transition, duration: interaction.duration) {
                openedKey = stack.last?.key
                openedKind = .navigate
            }
        case .back:
            back()
        case .overlay(let target):
            if openOverlay(target, interaction: interaction, activation: activation, source: source, stageSize: stageSize, swap: false) {
                openedKey = overlays.last?.key
                openedKind = .overlay
            }
        case .swapOverlay(let target):
            if openOverlay(target, interaction: interaction, activation: activation, source: source, stageSize: stageSize, swap: true) {
                openedKey = overlays.last?.key
                openedKind = .overlay
            }
        case .closeOverlay:
            closeOverlay()
        case .url(let target):
            if let url = URL(string: target) { openURL(url) }
        case .scrollTo:
            break // the screen scrolls itself
        }
        if activation.press, let openedKey, let openedKind {
            pressRevert = PrototypePressRevert(kind: openedKind, key: openedKey)
        }
    }

    private func anchorDesignPoint(
        for interaction: PrototypeInteraction,
        activation: PrototypeActivation,
        source: PrototypeEntry,
        stageSize: CGSize
    ) -> CGPoint? {
        guard let settings = interaction.overlay, settings.position == .anchor, let trigger = activation.triggerRect else { return nil }
        let base = baseBox(in: stageSize)
        var sourceScale = base.scale
        var sourceOrigin = base.origin
        if source.overlay != nil, let sourceFrame = frame(source.frameID) {
            let settings = source.overlay ?? PrototypeOverlaySettings()
            sourceScale = overlayScale(for: sourceFrame, settings: settings, baseScale: base.scale, stageSize: stageSize)
            let size = CGSize(width: CGFloat(sourceFrame.width) * sourceScale, height: CGFloat(sourceFrame.height) * sourceScale)
            sourceOrigin = overlayOrigin(settings: settings, size: size, base: base, stageSize: stageSize, anchor: source.anchorDesignPoint, scrollOffset: baseScrollOffset)
        }
        let offsetX = interaction.overlay?.offsetX ?? 0
        let offsetY = interaction.overlay?.offsetY ?? 0
        let stageX = sourceOrigin.x + (trigger.minX + CGFloat(offsetX)) * sourceScale
        let stageY = sourceOrigin.y + (trigger.minY + CGFloat(offsetY)) * sourceScale
        guard base.scale != 0 else { return nil }
        return CGPoint(x: (stageX - base.origin.x) / base.scale, y: (stageY - base.origin.y) / base.scale)
    }

    @discardableResult
    private func navigate(to target: String, transition: PrototypeInteraction.Transition, duration: Int) -> Bool {
        guard frame(target) != nil else {
            flash("That screen is no longer on the canvas.")
            return false
        }
        if !stack.isEmpty {
            stack[stack.count - 1].scrollOffset = baseScrollOffset
        }
        let entry = PrototypeEntry(frameID: target, transition: transition, duration: duration)
        activeTransition = transition
        reversingTransition = false
        update(transition: transition, duration: duration) {
            overlays = []
            baseScrollOffset = .zero
            stack.append(entry)
            if stack.count > 50 { stack.removeFirst(stack.count - 50) }
        }
        Task { await loadFrame(target) }
        return true
    }

    @discardableResult
    private func openOverlay(
        _ target: String,
        interaction: PrototypeInteraction,
        activation: PrototypeActivation,
        source: PrototypeEntry,
        stageSize: CGSize,
        swap: Bool
    ) -> Bool {
        guard frame(target) != nil else {
            flash("That screen is no longer on the canvas.")
            return false
        }
        let settings = interaction.overlay ?? PrototypeOverlaySettings()
        let entry = PrototypeEntry(
            frameID: target,
            transition: interaction.transition,
            duration: interaction.duration,
            overlay: settings,
            anchorDesignPoint: anchorDesignPoint(for: interaction, activation: activation, source: source, stageSize: stageSize)
        )
        update(transition: interaction.transition, duration: interaction.duration) {
            if swap, !overlays.isEmpty {
                overlays[overlays.count - 1] = entry
            } else {
                overlays.append(entry)
                if overlays.count > 20 { overlays.removeFirst(overlays.count - 20) }
            }
        }
        Task { await loadFrame(target) }
        return true
    }

    private func closeOverlay() {
        guard let leaving = overlays.last else { return }
        update(transition: leaving.transition, duration: leaving.duration) {
            if !overlays.isEmpty { overlays.removeLast() }
        }
    }

    private func releasePress() {
        guard let revert = pressRevert else { return }
        pressRevert = nil
        switch revert.kind {
        case .overlay:
            if overlays.last?.key == revert.key { closeOverlay() }
        case .navigate:
            if overlays.isEmpty, stack.last?.key == revert.key { back() }
        }
    }

    private func escapePressed() {
        if !overlays.isEmpty {
            closeOverlay()
        } else {
            dismiss()
        }
    }

    private func back() {
        if !overlays.isEmpty {
            closeOverlay()
            return
        }
        guard stack.count > 1 else { return }
        let leaving = stack[stack.count - 1]
        let target = stack[stack.count - 2]
        activeTransition = leaving.transition
        reversingTransition = true
        update(transition: leaving.transition, duration: leaving.duration) {
            if stack.count > 1 { stack.removeLast() }
            baseScrollOffset = target.scrollOffset ?? .zero
        }
    }

    private func restart() {
        activeTransition = .instant
        reversingTransition = false
        pressRevert = nil
        overlays = []
        baseScrollOffset = .zero
        stack = [PrototypeEntry(frameID: startFrameID)]
    }

    private func update(transition: PrototypeInteraction.Transition, duration: Int, _ change: () -> Void) {
        if transition == .instant || duration == 0 {
            change()
        } else {
            withAnimation(.easeInOut(duration: Double(duration) / 1000)) {
                change()
            }
        }
    }

    private func flash(_ message: String) {
        notice = message
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.4) {
            if notice == message { notice = nil }
        }
    }
}

private extension PrototypeInteraction.Transition {
    func playerTransition(reversed: Bool) -> AnyTransition {
        switch self {
        case .instant:
            return .identity
        case .dissolve:
            return .opacity
        case .slideLeft:
            return reversed
                ? .asymmetric(insertion: .identity, removal: .move(edge: .trailing))
                : .asymmetric(insertion: .move(edge: .trailing), removal: .identity)
        case .slideRight:
            return reversed
                ? .asymmetric(insertion: .identity, removal: .move(edge: .leading))
                : .asymmetric(insertion: .move(edge: .leading), removal: .identity)
        case .slideUp:
            return reversed
                ? .asymmetric(insertion: .identity, removal: .move(edge: .bottom))
                : .asymmetric(insertion: .move(edge: .bottom), removal: .identity)
        case .slideDown:
            return reversed
                ? .asymmetric(insertion: .identity, removal: .move(edge: .top))
                : .asymmetric(insertion: .move(edge: .top), removal: .identity)
        case .pushLeft:
            return reversed
                ? .asymmetric(insertion: .move(edge: .leading), removal: .move(edge: .trailing))
                : .asymmetric(insertion: .move(edge: .trailing), removal: .move(edge: .leading))
        case .pushRight:
            return reversed
                ? .asymmetric(insertion: .move(edge: .trailing), removal: .move(edge: .leading))
                : .asymmetric(insertion: .move(edge: .leading), removal: .move(edge: .trailing))
        }
    }
}
