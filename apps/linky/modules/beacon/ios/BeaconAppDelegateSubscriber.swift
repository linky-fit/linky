import ExpoModulesCore

/// Creates the engine at launch, as the shell's AppDelegate does.
public class BeaconAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // A Bluetooth relaunch may connect no scene, so the restored managers must exist before UIKit decides.
    _ = BeaconEngine.shared
    return true
  }
}
