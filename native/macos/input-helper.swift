// Freefall input helper: a small, long-lived process that performs a fixed set of
// desktop input operations. It reads one JSON request per line on stdin and writes
// one JSON response per line on stdout. It cannot run commands or scripts.
import Cocoa
import ApplicationServices
import Carbon.HIToolbox

let syntheticTag: Int64 = 0x46524545 // "FREE": marks events this process generates
let outputLock = NSLock()
let stateLock = NSLock()
var cancelGeneration = 0
var takeoverArmed = false
var lastTakeoverReport = Date.distantPast
var eventTapActive = false
var eventTap: CFMachPort?

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let line = String(data: data, encoding: .utf8) else { return }
    outputLock.lock(); defer { outputLock.unlock() }
    print(line)
    fflush(stdout)
}

struct HelperError: Error { let code: String; let message: String }

func currentGeneration() -> Int { stateLock.lock(); defer { stateLock.unlock() }; return cancelGeneration }
func bumpGeneration() { stateLock.lock(); cancelGeneration += 1; stateLock.unlock() }
func checkCancel(_ generation: Int) throws {
    if currentGeneration() != generation { throw HelperError(code: "cancelled", message: "Action cancelled") }
}

let source = CGEventSource(stateID: .hidSystemState)

func post(_ event: CGEvent?) throws {
    guard let event = event else { throw HelperError(code: "event_failed", message: "Could not create input event") }
    event.setIntegerValueField(.eventSourceUserData, value: syntheticTag)
    event.post(tap: .cghidEventTap)
}

func cursorPosition() -> CGPoint { CGEvent(source: nil)?.location ?? .zero }

func requireTrust() throws {
    if !AXIsProcessTrusted() {
        throw HelperError(code: "accessibility_denied",
                          message: "Input control permission is not granted. Enable it in System Settings > Privacy & Security > \(ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 27 ? "Device Control and Data Access" : "Accessibility").")
    }
}

func mouseEvent(_ type: CGEventType, _ point: CGPoint, _ button: CGMouseButton, clickState: Int64 = 1) throws {
    let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: button)
    event?.setIntegerValueField(.mouseEventClickState, value: clickState)
    try post(event)
}

/// Moves along an eased path. Aborts if cancelled, or if the pointer is not where we put it.
func glide(to target: CGPoint, durationMs: Double, generation: Int, dragging: Bool = false) throws {
    let start = cursorPosition()
    let steps = max(1, Int(durationMs / 10.0))
    var expected = start
    for i in 1...steps {
        try checkCancel(generation)
        let actual = cursorPosition()
        if i > 2 && hypot(actual.x - expected.x, actual.y - expected.y) > 40 {
            throw HelperError(code: "pointer_deviated", message: "The pointer moved unexpectedly (user input or pointer capture)")
        }
        let t = Double(i) / Double(steps)
        let e = t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2
        expected = CGPoint(x: start.x + (target.x - start.x) * e, y: start.y + (target.y - start.y) * e)
        try mouseEvent(dragging ? .leftMouseDragged : .mouseMoved, expected, .left)
        usleep(10_000)
    }
    usleep(30_000)
    let end = cursorPosition()
    if hypot(end.x - target.x, end.y - target.y) > 4 {
        throw HelperError(code: "pointer_confined", message: "The pointer did not reach the target; it may be confined or captured")
    }
}

func click(at point: CGPoint, button: String, count: Int, generation: Int) throws {
    let spec: (CGEventType, CGEventType, CGMouseButton)
    switch button {
    case "right": spec = (.rightMouseDown, .rightMouseUp, .right)
    case "middle": spec = (.otherMouseDown, .otherMouseUp, .center)
    default: spec = (.leftMouseDown, .leftMouseUp, .left)
    }
    for i in 1...max(1, min(count, 3)) {
        try checkCancel(generation)
        try mouseEvent(spec.0, point, spec.2, clickState: Int64(i))
        usleep(25_000)
        try mouseEvent(spec.1, point, spec.2, clickState: Int64(i))
        usleep(60_000)
    }
}

let keyCodes: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11,
    "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21,
    "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, "o": 31,
    "u": 32, "[": 33, "i": 34, "p": 35, "enter": 36, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41,
    "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49, "`": 50,
    "backspace": 51, "escape": 53, "f5": 96, "f6": 97, "f7": 98, "f3": 99, "f8": 100, "f9": 101,
    "f11": 103, "f10": 109, "f12": 111, "home": 115, "pageup": 116, "delete": 117, "f4": 118,
    "end": 119, "f2": 120, "pagedown": 121, "f1": 122, "left": 123, "right": 124, "down": 125, "up": 126
]

let modifierSpecs: [String: (CGKeyCode, CGEventFlags)] = [
    "cmd": (55, .maskCommand), "shift": (56, .maskShift), "alt": (58, .maskAlternate), "ctrl": (59, .maskControl)
]

func pressKey(_ key: String, modifiers: [String]) throws {
    guard let code = keyCodes[key] else { throw HelperError(code: "unsupported_key", message: "Unsupported key: \(key)") }
    var flags: CGEventFlags = []
    var held: [CGKeyCode] = []
    defer {
        // Always release modifiers, even on failure.
        for modCode in held.reversed() {
            let up = CGEvent(keyboardEventSource: source, virtualKey: modCode, keyDown: false)
            up?.flags = []
            try? post(up)
        }
    }
    for name in modifiers {
        guard let spec = modifierSpecs[name] else { throw HelperError(code: "unsupported_key", message: "Unsupported modifier: \(name)") }
        flags.insert(spec.1)
        let down = CGEvent(keyboardEventSource: source, virtualKey: spec.0, keyDown: true)
        down?.flags = flags
        try post(down)
        held.append(spec.0)
        usleep(10_000)
    }
    for isDown in [true, false] {
        let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: isDown)
        event?.flags = flags
        try post(event)
        usleep(15_000)
    }
}

func typeText(_ text: String, generation: Int) throws {
    // Newlines and tabs are sent as real keys; everything else as Unicode.
    var buffer: [UniChar] = []
    func flush() throws {
        if buffer.isEmpty { return }
        for isDown in [true, false] {
            let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: isDown)
            event?.flags = []
            event?.keyboardSetUnicodeString(stringLength: buffer.count, unicodeString: buffer)
            try post(event)
        }
        buffer.removeAll()
        usleep(12_000)
    }
    for character in text {
        try checkCancel(generation)
        if IsSecureEventInputEnabled() { throw HelperError(code: "secure_input", message: "A secure (password) field is active; typing refused") }
        if character == "\n" || character == "\r\n" { try flush(); try pressKey("enter", modifiers: ["shift"]); continue }
        if character == "\t" { try flush(); try pressKey("tab", modifiers: []); continue }
        let units = Array(String(character).utf16)
        if buffer.count + units.count > 16 { try flush() }
        buffer.append(contentsOf: units)
    }
    try flush()
}

func axString(_ element: AXUIElement, _ attribute: String) -> String? {
    var value: CFTypeRef?
    if AXUIElementCopyAttributeValue(element, attribute as CFString, &value) != .success { return nil }
    return value as? String
}

func cursorVisible() -> Bool? {
    // CGCursorIsVisible is deprecated but still exported; treat it as a hint only.
    typealias Fn = @convention(c) () -> Int32
    guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGCursorIsVisible") else { return nil }
    return unsafeBitCast(symbol, to: Fn.self)() != 0
}

func systemState() -> [String: Any] {
    let position = cursorPosition()
    var result: [String: Any] = [
        "x": position.x, "y": position.y,
        "accessibility": AXIsProcessTrusted(),
        "secureInput": IsSecureEventInputEnabled(),
        "takeoverDetection": eventTapActive ? "event-tap" : "position-check"
    ]
    if let visible = cursorVisible() { result["cursorVisible"] = visible }
    if let app = NSWorkspace.shared.frontmostApplication {
        result["app"] = app.localizedName ?? ""
        result["bundleId"] = app.bundleIdentifier ?? ""
        result["pid"] = Int(app.processIdentifier)
        // Fullscreen heuristic: a normal-layer window of the front app covering a whole display.
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        var count: UInt32 = 0
        var displays = [CGDirectDisplayID](repeating: 0, count: 8)
        CGGetActiveDisplayList(8, &displays, &count)
        var fullscreen = false
        for window in windows {
            guard (window[kCGWindowOwnerPID as String] as? Int) == Int(app.processIdentifier),
                  (window[kCGWindowLayer as String] as? Int) == 0,
                  let boundsDict = window[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: boundsDict) else { continue }
            for i in 0..<Int(count) where bounds.equalTo(CGDisplayBounds(displays[i])) { fullscreen = true }
        }
        result["fullscreen"] = fullscreen
    }
    if AXIsProcessTrusted() {
        let system = AXUIElementCreateSystemWide()
        var focused: CFTypeRef?
        if AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &focused) == .success,
           let value = focused, CFGetTypeID(value) == AXUIElementGetTypeID() {
            let element = value as! AXUIElement
            var pid: pid_t = 0
            AXUIElementGetPid(element, &pid)
            result["focused"] = [
                "role": axString(element, kAXRoleAttribute) ?? "",
                "subrole": axString(element, kAXSubroleAttribute) ?? "",
                "pid": Int(pid)
            ] as [String: Any]
        }
    }
    return result
}

func number(_ request: [String: Any], _ key: String) throws -> Double {
    guard let value = (request[key] as? NSNumber)?.doubleValue, value.isFinite else {
        throw HelperError(code: "bad_request", message: "Missing number: \(key)")
    }
    return value
}

func handle(_ request: [String: Any], generation: Int) throws -> [String: Any] {
    let op = request["op"] as? String ?? ""
    let duration = (request["durationMs"] as? NSNumber)?.doubleValue ?? 300
    switch op {
    case "state":
        return systemState()
    case "prompt_accessibility":
        let options = [kAXTrustedCheckOptionPrompt.takeRetainedValue() as String: true] as CFDictionary
        return ["accessibility": AXIsProcessTrustedWithOptions(options)]
    case "arm":
        takeoverArmed = (request["armed"] as? Bool) ?? false
        return [:]
    case "move", "click", "drag", "scroll", "key", "type":
        try requireTrust()
        try checkCancel(generation)
    default:
        throw HelperError(code: "bad_request", message: "Unknown operation")
    }
    switch op {
    case "move":
        try glide(to: CGPoint(x: try number(request, "x"), y: try number(request, "y")), durationMs: duration, generation: generation)
    case "click":
        let point = CGPoint(x: try number(request, "x"), y: try number(request, "y"))
        try glide(to: point, durationMs: duration, generation: generation)
        try click(at: point, button: request["button"] as? String ?? "left",
                  count: (request["count"] as? NSNumber)?.intValue ?? 1, generation: generation)
    case "drag":
        let from = CGPoint(x: try number(request, "x"), y: try number(request, "y"))
        let to = CGPoint(x: try number(request, "toX"), y: try number(request, "toY"))
        try glide(to: from, durationMs: duration, generation: generation)
        try mouseEvent(.leftMouseDown, from, .left)
        var released = false
        defer { if !released { try? mouseEvent(.leftMouseUp, cursorPosition(), .left) } }
        usleep(150_000)
        try glide(to: to, durationMs: max(duration, 400), generation: generation, dragging: true)
        usleep(150_000)
        try mouseEvent(.leftMouseUp, to, .left)
        released = true
    case "scroll":
        let point = CGPoint(x: try number(request, "x"), y: try number(request, "y"))
        try glide(to: point, durationMs: duration, generation: generation)
        let dy = try number(request, "dy")
        let dx = try number(request, "dx")
        let steps = 8
        for _ in 0..<steps {
            try checkCancel(generation)
            // Positive dy means "scroll down", which is a negative wheel value.
            try post(CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2,
                             wheel1: Int32(-dy / Double(steps)), wheel2: Int32(-dx / Double(steps)), wheel3: 0))
            usleep(15_000)
        }
    case "key":
        try pressKey(request["key"] as? String ?? "", modifiers: request["modifiers"] as? [String] ?? [])
    case "type":
        try typeText(request["text"] as? String ?? "", generation: generation)
    default:
        break
    }
    let position = cursorPosition()
    return ["x": position.x, "y": position.y]
}

// Physical-input monitor: any mouse movement or button press we did not generate.
func startEventTap() {
    let types: [CGEventType] = [.mouseMoved, .leftMouseDown, .rightMouseDown, .otherMouseDown, .leftMouseDragged]
    let mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
    let callback: CGEventTapCallBack = { _, type, event, _ in
        // macOS disables a slow tap; turn it back on so takeover detection keeps working.
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let tap = eventTap { CGEvent.tapEnable(tap: tap, enable: true) }
            return Unmanaged.passUnretained(event)
        }
        if takeoverArmed && event.getIntegerValueField(.eventSourceUserData) != syntheticTag {
            let dx = abs(event.getIntegerValueField(.mouseEventDeltaX))
            let dy = abs(event.getIntegerValueField(.mouseEventDeltaY))
            let isMove = event.type == .mouseMoved || event.type == .leftMouseDragged
            if (!isMove || dx + dy >= 3) && Date().timeIntervalSince(lastTakeoverReport) > 0.5 {
                lastTakeoverReport = Date()
                bumpGeneration()
                emit(["event": "user_takeover"])
            }
        }
        return Unmanaged.passUnretained(event)
    }
    guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
                                      eventsOfInterest: mask, callback: callback, userInfo: nil) else { return }
    let runLoopSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
    CFRunLoopAddSource(CFRunLoopGetMain(), runLoopSource, .commonModes)
    eventTap = tap
    CGEvent.tapEnable(tap: tap, enable: true)
    eventTapActive = true
}

let worker = DispatchQueue(label: "freefall.input")

DispatchQueue.global().async {
    while let line = readLine() {
        guard let data = line.data(using: .utf8),
              let request = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let id = request["id"] as? NSNumber else { continue }
        // Cancel is handled on the reader thread so it can interrupt a running action.
        if request["op"] as? String == "cancel" {
            bumpGeneration()
            emit(["id": id, "ok": true])
            continue
        }
        let generation = currentGeneration()
        worker.async {
            do {
                var response = try handle(request, generation: generation)
                response["id"] = id
                response["ok"] = true
                emit(response)
            } catch let error as HelperError {
                emit(["id": id, "ok": false, "code": error.code, "error": error.message])
            } catch {
                emit(["id": id, "ok": false, "code": "failed", "error": String(describing: error)])
            }
        }
    }
    exit(0)
}

startEventTap()
RunLoop.main.run()
