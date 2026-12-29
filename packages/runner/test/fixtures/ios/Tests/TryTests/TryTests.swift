import XCTest
@testable import Try

final class TryTests: XCTestCase {
  func testGreeting() { XCTAssertEqual(Greeting(name: "Fenir").text, "Hello, Fenir") }
}
