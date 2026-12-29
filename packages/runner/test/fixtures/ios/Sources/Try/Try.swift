import SwiftUI

public struct Greeting: View {
  public let name: String
  public init(name: String) { self.name = name }
  public var text: String { "Hello, \(name)" }
  public var body: some View { Text(text) }
}
