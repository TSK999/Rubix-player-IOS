// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "RubixShellCore",
    platforms: [.iOS(.v15), .macOS(.v13)],
    products: [.library(name: "RubixShellCore", targets: ["RubixShellCore"])],
    targets: [
        .target(name: "RubixShellCore", resources: [.process("Resources")]),
        .testTarget(name: "RubixShellCoreTests", dependencies: ["RubixShellCore"], resources: [.copy("Fixtures")])
    ]
)
