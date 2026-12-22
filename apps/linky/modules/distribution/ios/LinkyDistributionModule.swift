import ExpoModulesCore
import MarketplaceKit

public final class LinkyDistributionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LinkyDistribution")

    AsyncFunction("current") { () async throws -> String in
      guard #available(iOS 17.4, *) else { return "unknown" }
      switch try await AppDistributor.current {
      case .appStore: return "appStore"
      case .testFlight: return "testFlight"
      case .marketplace: return "iosMarketplace"
      case .other where Bundle.main.bundleIdentifier == "fit.linky.expo.dev": return "development"
      default: return "unknown"
      }
    }
  }
}
