import AppKit
import CoreAudio
import CoreMediaIO

enum Presence {
    static var recording: Bool {
        func audio(_ id: UInt32, _ property: UInt32) -> UInt32 {
            var address = AudioObjectPropertyAddress(mSelector: property, mScope: kAudioObjectPropertyScopeGlobal, mElement: 0)
            var size: UInt32 = 4, value: UInt32 = 0
            return AudioObjectGetPropertyData(id, &address, 0, nil, &size, &value) == noErr ? value : 0
        }
        let mic = audio(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultInputDevice)
        if mic != 0 && audio(mic, kAudioDevicePropertyDeviceIsRunningSomewhere) != 0 { return true }
        var address = CMIOObjectPropertyAddress(mSelector: UInt32(kCMIOHardwarePropertyDevices),
                                                mScope: UInt32(kCMIOObjectPropertyScopeGlobal), mElement: 0)
        let system = CMIOObjectID(kCMIOObjectSystemObject)
        var size: UInt32 = 0, used: UInt32 = 0
        guard CMIOObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr, size > 0 else { return false }
        var devices = [CMIOObjectID](repeating: 0, count: Int(size) / 4)
        guard CMIOObjectGetPropertyData(system, &address, 0, nil, size, &used, &devices) == noErr else { return false }
        address.mSelector = UInt32(kCMIODevicePropertyDeviceIsRunningSomewhere)
        return devices.contains { id in
            var value: UInt32 = 0
            return CMIOObjectGetPropertyData(id, &address, 0, nil, 4, &used, &value) == noErr && value != 0
        }
    }

    static var idle: Bool {
        let events: [CGEventType] = [.keyDown, .flagsChanged, .mouseMoved, .scrollWheel, .leftMouseDown, .rightMouseDown,
                                     .otherMouseDown, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged]
        return events.allSatisfy { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) >= 300 }
    }
}
