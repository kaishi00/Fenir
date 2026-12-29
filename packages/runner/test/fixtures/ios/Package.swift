// swift-tools-version: 5.9
import PackageDescription

let package = Package(
  name: "Try",
  platforms: [.iOS(.v16), .macOS(.v13)],
  products: [.library(name: "Try", targets: ["Try"])],
  targets: [.target(name: "Try"), .testTarget(name: "TryTests", dependencies: ["Try"])]
)
