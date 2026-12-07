// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "QvpKit",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [
        .library(name: "QvpKit", targets: ["QvpKit"]),
    ],
    targets: [
        .binaryTarget(name: "QvpEngine", path: "QvpEngine.xcframework"),
        .target(
            name: "QvpKit",
            dependencies: ["QvpEngine"],
            path: "Sources/QvpKit"
        ),
    ]
)
