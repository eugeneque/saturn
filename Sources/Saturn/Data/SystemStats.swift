import Darwin
import Foundation
import IOKit.ps

/// Состояние Mac для виджета «Система»: батарея, память, диск, нагрузка процессора и время работы.
struct SystemStats {
    var battery: Double?
    var charging = false
    var memoryUsed: Double = 0
    var memoryTotal: Double = 0
    var diskFree: Double = 0
    var diskTotal: Double = 0
    var cpu: Double = 0
    var uptime: TimeInterval = 0

    var memoryFraction: Double { memoryTotal > 0 ? memoryUsed / memoryTotal : 0 }
    var diskUsedFraction: Double { diskTotal > 0 ? 1 - diskFree / diskTotal : 0 }

    static func read() -> SystemStats {
        var s = SystemStats()

        if let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(),
           let list = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef] {
            for ps in list {
                guard let d = IOPSGetPowerSourceDescription(info, ps)?.takeUnretainedValue() as? [String: Any],
                      let cap = d[kIOPSCurrentCapacityKey] as? Int, let max = d[kIOPSMaxCapacityKey] as? Int, max > 0 else { continue }
                s.battery = Double(cap) / Double(max)
                s.charging = (d[kIOPSPowerSourceStateKey] as? String) == kIOPSACPowerValue
            }
        }

        s.memoryTotal = Double(ProcessInfo.processInfo.physicalMemory)
        var vm = vm_statistics64()
        var count = mach_msg_type_number_t(MemoryLayout<vm_statistics64>.size / MemoryLayout<integer_t>.size)
        let ok = withUnsafeMutablePointer(to: &vm) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { host_statistics64(mach_host_self(), HOST_VM_INFO64, $0, &count) }
        }
        if ok == KERN_SUCCESS {
            let page = Double(vm_kernel_page_size)
            // Как «Использовано памяти» в Мониторинге: активная + в памяти ядра + сжатая.
            s.memoryUsed = (Double(vm.active_count) + Double(vm.wire_count) + Double(vm.compressor_page_count)) * page
        }

        if let v = try? URL(fileURLWithPath: "/").resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey, .volumeTotalCapacityKey]) {
            s.diskFree = Double(v.volumeAvailableCapacityForImportantUsage ?? 0)
            s.diskTotal = Double(v.volumeTotalCapacity ?? 0)
        }

        var load = [Double](repeating: 0, count: 3)
        if getloadavg(&load, 3) > 0 {
            s.cpu = min(load[0] / Double(ProcessInfo.processInfo.activeProcessorCount), 1)
        }
        s.uptime = ProcessInfo.processInfo.systemUptime
        return s
    }

    static func bytes(_ v: Double) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(v), countStyle: .memory)
    }
}
