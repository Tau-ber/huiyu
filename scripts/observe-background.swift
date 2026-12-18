// Optional macOS side check. Sample only the disposable SU7 test hosts.
// Pass a duration in seconds and a file whose creation ends sampling.
import AppKit
import Foundation

guard CommandLine.arguments.count == 3, let seconds = Double(CommandLine.arguments[1]), seconds > 0 else {
    print("Usage: observe-background seconds stop-file")
    exit(2)
}
let sentinel = CommandLine.arguments[2]
let limit = Date().addingTimeInterval(seconds)
var pids = Set<pid_t>()
var samples = 0
var active = 0
var regular = 0
while Date() < limit && !FileManager.default.fileExists(atPath: sentinel) {
    autoreleasepool {
        let running = NSRunningApplication.runningApplications(withBundleIdentifier: "local.su7.companion.quiet")
        for host in running {
            pids.insert(host.processIdentifier)
            samples += 1
            if host.isActive { active += 1 }
            if host.activationPolicy == .regular { regular += 1 }
        }
    }
    RunLoop.current.run(until: Date().addingTimeInterval(0.025))
}
print("Test host count", pids.count, "samples", samples, "active", active, "regular policy", regular)
if samples == 0 || active != 0 || regular != 0 { exit(1) }
