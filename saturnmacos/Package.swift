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
    dependencies: [
        // Автообновление: приложение само узнаёт о новой версии на сервере и ставит её (scripts/release.sh).
        .package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.6.4"),
    ],
    targets: [
        .testTarget(name: "SaturnTests", dependencies: ["Saturn"], path: "Tests/SaturnTests"),
        .executableTarget(
            name: "Saturn",
            dependencies: [.product(name: "Sparkle", package: "Sparkle")],
            path: "Sources/Saturn",
            // Sparkle.framework лежит в Contents/Frameworks (scripts/build-app.sh).
            linkerSettings: [.linkedLibrary("sqlite3"), .unsafeFlags(["-Xlinker", "-rpath", "-Xlinker", "@executable_path/../Frameworks"])]
        ),
        .target(
            name: "MusicBridge",
            path: "Sources/MusicBridge",
            cSettings: [.unsafeFlags(["-fobjc-arc"])],
            linkerSettings: [.linkedFramework("Foundation")]
        ),
    ]
)
