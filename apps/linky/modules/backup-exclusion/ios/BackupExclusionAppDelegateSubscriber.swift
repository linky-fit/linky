import ExpoModulesCore

/// Keeps every file the app writes out of iCloud and computer backups; Caches and tmp never enter one.
public class BackupExclusionAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    for directory in [FileManager.SearchPathDirectory.documentDirectory, .libraryDirectory] {
      guard var url = FileManager.default.urls(for: directory, in: .userDomainMask).first else { continue }
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      do {
        try url.setResourceValues(values)
      } catch {
        let failure = error as NSError
        NSLog("Linky could not keep %@ out of backups: %@ %ld", url.lastPathComponent, failure.domain, failure.code)
      }
    }
    return true
  }
}
