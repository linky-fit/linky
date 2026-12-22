import ExpoModulesCore

public final class LinkyUpdatesSubscriber: ExpoAppDelegateSubscriber {
  public func appDelegateWillBeginInitialization() {
    // Expo reads UpdatesConfigOverride before JS starts. Only the development app can switch on iOS.
    guard Bundle.main.bundleIdentifier == "fit.linky.app" else { return }
    UserDefaults.standard.removeObject(forKey: "dev.expo.updates.updatesConfigOverride")
  }
}
