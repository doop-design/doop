import Foundation
import SwiftUI
import UIKit

/// One prototype interaction parsed from a hit element. This mirrors the
/// attribute grammar in shared/prototype.ts; the native spike plays click
/// navigation, back and URL actions, and reports the rest as unsupported.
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

    static let defaultDuration = 300

    static func parse(info: BlitzDocument.ElementInfo) -> [PrototypeInteraction] {
        var parsed: [PrototypeInteraction] = []
        if info.protoOn != nil || info.protoAction != nil,
           let single = parseOne(on: info.protoOn, action: info.protoAction, transition: info.protoTransition, duration: info.protoDuration) {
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
                  let interaction = parseOne(on: dictionary["on"], action: dictionary["action"], transition: dictionary["transition"], duration: dictionary["duration"]) else { continue }
            parsed.append(interaction)
        }
        return parsed
    }

    private static func parseOne(on: Any?, action: Any?, transition: Any?, duration: Any?) -> PrototypeInteraction? {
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
        if actionText == "back" {
            action = .back
        } else if actionText == "close-overlay" {
            action = .closeOverlay
        } else if let match = prefixedAction(actionText, verbs: ["navigate", "overlay", "swap-overlay"]), isFrameTarget(match.target) {
            switch match.verb {
            case "navigate": action = .navigate(match.target)
            case "overlay": action = .overlay(match.target)
            default: action = .swapOverlay(match.target)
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
        return PrototypeInteraction(trigger: trigger, action: action, transition: parsedTransition, duration: parsedDuration)
    }

    private static func string(_ value: Any?) -> String? {
        if let text = value as? String {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        }
        if let number = value as? NSNumber { return number.stringValue }
        return nil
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

/// A frame rendered by Blitz for prototype playback. The view owns one document,
/// scales the bitmap like the web player (fit small screens, never enlarge past
/// the design size), and resolves taps through Blitz's element hit-test chain.
struct PrototypeFrameSurface: UIViewRepresentable {
    let frame: DesignFrame
    let baseURL: URL
    let onInteraction: (PrototypeInteraction) -> Void

    func makeUIView(context: Context) -> PrototypeFrameView {
        PrototypeFrameView(frame: frame, baseURL: baseURL, onInteraction: onInteraction)
    }

    func updateUIView(_ view: PrototypeFrameView, context: Context) {
        view.configure(frame: frame, baseURL: baseURL, onInteraction: onInteraction)
    }

    static func dismantleUIView(_ view: PrototypeFrameView, coordinator: ()) {
        view.cancel()
    }
}

@MainActor
final class PrototypeFrameView: UIView {
    private let bitmap = CALayer()
    private var document: BlitzDocument?
    private var frameID = ""
    private var html = ""
    private var designSize = CGSize.zero
    private var serverOrigin: URL?
    private var onInteraction: (PrototypeInteraction) -> Void
    private var generation = 0
    private var rendering = false
    private var dirty = true
    private var renderWork: DispatchWorkItem?

    init(frame: DesignFrame, baseURL: URL, onInteraction: @escaping (PrototypeInteraction) -> Void) {
        self.onInteraction = onInteraction
        super.init(frame: .zero)
        backgroundColor = .black
        bitmap.contentsGravity = .resize
        bitmap.contentsScale = UIScreen.main.scale
        bitmap.magnificationFilter = .linear
        bitmap.minificationFilter = .trilinear
        layer.addSublayer(bitmap)
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        addGestureRecognizer(tap)
        configure(frame: frame, baseURL: baseURL, onInteraction: onInteraction)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    func configure(frame: DesignFrame, baseURL: URL, onInteraction: @escaping (PrototypeInteraction) -> Void) {
        self.onInteraction = onInteraction
        serverOrigin = baseURL
        let size = CGSize(width: frame.width, height: frame.height)
        if designSize != size {
            designSize = size
            setNeedsLayout()
        }
        guard frame.id != frameID || frame.html != html else { return }
        frameID = frame.id
        html = frame.html
        bitmap.contents = nil
        prepareDocument()
    }

    func cancel() {
        generation += 1
        renderWork?.cancel()
        let old = document
        document = nil
        if let old {
            BlitzDocument.queue.async { _ = old }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard designSize.width > 0, designSize.height > 0, bounds.width > 0, bounds.height > 0 else {
            bitmap.frame = .zero
            return
        }
        let scale = min(min(bounds.width / designSize.width, bounds.height / designSize.height), 1)
        let size = CGSize(width: designSize.width * scale, height: designSize.height * scale)
        bitmap.frame = CGRect(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width, height: size.height)
    }

    private func prepareDocument() {
        generation += 1
        let expected = generation
        guard let baseURL = serverOrigin, designSize.width > 0, designSize.height > 0 else { return }
        let html = self.html
        let size = designSize
        // Full-screen playback needs at most 2x. Very large web frames still
        // stay within a side/pixel budget instead of allocating an unbounded bitmap.
        let sideCap = 4096 / max(max(size.width, size.height), 1)
        let areaCap = (10_000_000 / max(size.width * size.height, 1)).squareRoot()
        let density = Float(min(min(UIScreen.main.scale, 2), min(sideCap, areaCap)))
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

    private func renderNow() {
        guard let document else { return }
        guard !rendering else {
            dirty = true
            return
        }
        rendering = true
        dirty = false
        let expected = generation
        BlitzDocument.queue.async { [weak self] in
            let image = document.render()
            let loading = document.isLoading
            DispatchQueue.main.async {
                guard let self else { return }
                self.rendering = false
                guard expected == self.generation else { return }
                if let image {
                    CATransaction.begin()
                    CATransaction.setDisableActions(true)
                    self.bitmap.contents = image
                    CATransaction.commit()
                }
                if loading || self.dirty {
                    self.scheduleRender()
                }
            }
        }
    }

    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        guard gesture.state == .ended, designSize.width > 0, designSize.height > 0 else { return }
        let location = gesture.location(in: self)
        guard bitmap.frame.contains(location), bitmap.frame.width > 0 else { return }
        let scale = bitmap.frame.width / designSize.width
        let point = CGPoint(x: (location.x - bitmap.frame.minX) / scale, y: (location.y - bitmap.frame.minY) / scale)
        guard point.x >= 0, point.y >= 0, point.x <= designSize.width, point.y <= designSize.height, let document else { return }
        let expected = generation
        BlitzDocument.queue.async { [weak self] in
            var node = document.element(at: point)
            var found: PrototypeInteraction?
            while let current = node {
                if let info = document.info(for: current),
                   let interaction = PrototypeInteraction.parse(info: info).first(where: { $0.trigger == .click }) {
                    found = interaction
                    break
                }
                node = document.parent(of: current)
            }
            DispatchQueue.main.async {
                guard let self, expected == self.generation, let found else { return }
                self.onInteraction(found)
            }
        }
    }
}

private struct PrototypeEntry {
    let key = UUID()
    var frameID: String
    var transition: PrototypeInteraction.Transition = .instant
    var duration: Int = 0
}

/// The native prototype player spike. Unlike the web player it does not execute
/// frame scripts: Blitz paints the current frame, and taps hit-test interaction
/// attributes in that document. Unsupported interactions are explicit notices.
struct PrototypePlayerView: View {
    @ObservedObject var model: CanvasModel
    let startFrameID: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var stack: [PrototypeEntry]
    @State private var activeTransition: PrototypeInteraction.Transition = .instant
    @State private var reversingTransition = false
    @State private var notice: String?
    /// HTML fetched on demand for a flow screen outside the canvas's resident
    /// frame-view window. The canvas keeps geometry for every frame but evicts
    /// most documents, so the player cannot rely on `hasPreview` alone.
    @State private var loadedHTML: [String: String] = [:]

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
        ZStack {
            Color.black.ignoresSafeArea()
            if let frame = currentFrame {
                if frame.hasPreview {
                    PrototypeFrameSurface(frame: frame, baseURL: model.client.server.origin) { interaction in
                        perform(interaction)
                    }
                    .id(currentEntry.key)
                    .transition(activeTransition.playerTransition(reversed: reversingTransition))
                    .ignoresSafeArea()
                } else {
                    ProgressView()
                        .tint(.white)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            } else {
                missingFrame
            }
            chrome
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
        .background(Color.black)
        .statusBarHidden(true)
        .task(id: currentEntry.frameID) {
            await loadCurrentFrame()
        }
    }

    private var currentFrame: DesignFrame? {
        guard var value = frame(currentEntry.frameID) else { return nil }
        if !value.hasPreview, let html = loadedHTML[value.id] {
            value.html = html
        }
        return value
    }

    private func loadCurrentFrame() async {
        let id = currentEntry.frameID
        guard frame(id) != nil, frame(id)?.hasPreview != true, loadedHTML[id] == nil else { return }
        do {
            let data = try await model.client.data(FrameViewPage.path(canvas: model.id, ids: [id]), method: "GET")
            let views = try FrameViewPage.decode(data, requested: [id])
            guard !Task.isCancelled else { return }
            if let html = views.first?.html {
                loadedHTML[id] = html
            } else {
                flash("This screen could not be loaded.")
            }
        } catch {
            guard !Task.isCancelled else { return }
            flash("This screen could not be loaded.")
        }
    }

    private var missingFrame: some View {
        VStack(spacing: 16) {
            Image(systemName: "rectangle.slash")
                .font(.largeTitle)
                .foregroundStyle(.secondary)
            Text("This screen is no longer on the canvas.")
                .foregroundStyle(.white)
            Button("Back", action: back)
                .disabled(stack.count < 2)
                .buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var chrome: some View {
        VStack {
            HStack {
                chromeButton("xmark", label: "Close prototype") { dismiss() }
                Spacer()
                chromeButton("chevron.left", label: "Prototype back", disabled: stack.count < 2, action: back)
                chromeButton("arrow.clockwise", label: "Restart prototype", action: restart)
            }
            .padding(.horizontal, 14)
            .padding(.top, 12)
            Spacer()
        }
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

    private func perform(_ interaction: PrototypeInteraction) {
        switch interaction.action {
        case .navigate(let target):
            navigate(to: target, transition: interaction.transition, duration: interaction.duration)
        case .back:
            back()
        case .url(let target):
            if let url = URL(string: target) { openURL(url) }
        case .overlay, .swapOverlay:
            flash("Overlays are not supported in this native spike yet.")
        case .closeOverlay:
            break
        case .scrollTo:
            flash("Scroll-to is not supported in this native spike yet.")
        }
    }

    private func navigate(to target: String, transition: PrototypeInteraction.Transition, duration: Int) {
        guard frame(target) != nil else {
            flash("That screen is no longer on the canvas.")
            return
        }
        let entry = PrototypeEntry(frameID: target, transition: transition, duration: duration)
        activeTransition = transition
        reversingTransition = false
        update(transition: transition, duration: duration) {
            stack.append(entry)
            if stack.count > 100 { stack.removeFirst(stack.count - 100) }
        }
    }

    private func back() {
        guard stack.count > 1 else { return }
        let leaving = stack[stack.count - 1]
        activeTransition = leaving.transition
        reversingTransition = true
        update(transition: leaving.transition, duration: leaving.duration) {
            if stack.count > 1 { stack.removeLast() }
        }
    }

    private func restart() {
        activeTransition = .instant
        reversingTransition = false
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
        case .slideLeft, .pushLeft:
            return reversed
                ? .asymmetric(insertion: .move(edge: .leading), removal: .move(edge: .trailing))
                : .asymmetric(insertion: .move(edge: .trailing), removal: .move(edge: .leading))
        case .slideRight, .pushRight:
            return reversed
                ? .asymmetric(insertion: .move(edge: .trailing), removal: .move(edge: .leading))
                : .asymmetric(insertion: .move(edge: .leading), removal: .move(edge: .trailing))
        case .slideUp:
            return reversed
                ? .asymmetric(insertion: .move(edge: .top), removal: .move(edge: .bottom))
                : .asymmetric(insertion: .move(edge: .bottom), removal: .move(edge: .top))
        case .slideDown:
            return reversed
                ? .asymmetric(insertion: .move(edge: .bottom), removal: .move(edge: .top))
                : .asymmetric(insertion: .move(edge: .top), removal: .move(edge: .bottom))
        }
    }
}
