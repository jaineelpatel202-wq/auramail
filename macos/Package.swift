// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "AuraMail",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(
            name: "AuraMail",
            path: "Sources/AuraMail"
        )
    ]
)
