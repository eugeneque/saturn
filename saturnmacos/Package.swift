// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "Saturn",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "Saturn", targets: ["Saturn"]),
        // Мост к «Сейчас играет»: грузится в /usr/bin/perl, а не в Saturn (см. MusicHub.swift).
        .library(name: "MusicBridge", type: .dynamic, targets: ["MusicBridge"]),
    ],
    targets: [
        .executableTarget(
            name: "Saturn",
            path: "Sources/Saturn",
            linkerSettings: [.linkedLibrary("sqlite3")]
        ),
        .target(
            name: "MusicBridge",
            path: "Sources/MusicBridge",
            cSettings: [.unsafeFlags(["-fobjc-arc"])],
            linkerSettings: [.linkedFramework("Foundation")]
        ),
    ]
)
