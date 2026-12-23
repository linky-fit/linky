import ExpoModulesCore
import MarketplaceKit

public final class LinkyDistributionModule: Module {
  // PushKit and Expo must agree even when a push launches the app without a scene.
  public static let current = Task<String, Never> {
    guard #available(iOS 17.4, *) else { return "unknown" }
    guard let source = try? await AppDistributor.current else { return "unknown" }
    switch source {
    case .appStore: return "appStore"
    case .testFlight: return "testFlight"
    case .marketplace: return "iosMarketplace"
    case .other where Bundle.main.bundleIdentifier == "fit.linky.expo.dev": return "development"
    default: return "unknown"
    }
  }

  public static let voiceDistributions =
    Bundle.main.object(forInfoDictionaryKey: "LinkyVoiceDistributions") as? [String] ?? []

  public func definition() -> ModuleDefinition {
    Name("LinkyDistribution")

    // Constants.expoConfig can belong to a downloaded bundle.
    Constant("voiceDistributions") { Self.voiceDistributions }
    Constant("embeddedChannel") { () -> String? in
      guard let url = Bundle.main.url(forResource: "Expo", withExtension: "plist"),
            let config = try? NSDictionary(contentsOf: url, error: ()),
            let headers = config["EXUpdatesRequestHeaders"] as? [String: String] else { return nil }
      return headers["expo-channel-name"]
    }

    AsyncFunction("current") { () async -> String in
      await Self.current.value
    }
  }
}
