import CoreBluetooth
import ExpoModulesCore

/// `LinkyBeacon`: the shell's Capacitor plugin calls, with the engine's events under the Android shell's event names.
public final class BeaconModule: Module, BeaconEngineListener {
  private static let eventNames = [
    "permission": "linky-beacon-permission",
    "status": "linky-beacon-status",
    "nearby": "linky-beacon-nearby",
    "identities": "linky-beacon-identities",
    "openConversation": "linky-beacon-open-conversation"
  ]

  private let permissionLock = NSLock()
  private var lastPermission = BeaconModule.authorizationState()

  public func definition() -> ModuleDefinition {
    Name("LinkyBeacon")

    Events(Array(Self.eventNames.values))

    OnStartObserving {
      DispatchQueue.main.async { BeaconEngine.shared.listener = self }
    }

    OnStopObserving {
      DispatchQueue.main.async {
        if BeaconEngine.shared.listener === self {
          BeaconEngine.shared.listener = nil
        }
      }
    }

    // The last state the engine reported; the fresh one follows as a permission event, as in the Vite app on iOS.
    Function("getPermissionState") { () -> String in
      DispatchQueue.main.async {
        self.beaconEngine(emitted: "permission", data: ["state": BeaconEngine.shared.checkPermission()], retain: false)
      }
      return self.permission
    }

    Function("requestPermissions") {
      DispatchQueue.main.async { BeaconEngine.shared.requestPermissions() }
    }

    Function("setKeys") { (json: String) in
      let contacts = Self.contacts(fromJson: json)
      DispatchQueue.main.async { BeaconEngine.shared.setContacts(contacts) }
    }

    Function("setTrade") { (trade: String) in
      let state: UInt8 = switch trade {
      case "buy": BeaconCodec.stateBuy
      case "sell": BeaconCodec.stateSell
      default: BeaconCodec.stateNearby
      }
      DispatchQueue.main.async { BeaconEngine.shared.setTrade(state) }
    }

    Function("setIdentity") { (pubkeyHex: String) in
      let pubkey = BeaconCodec.unhex(pubkeyHex, length: BeaconCodec.pubkeyBytes)
      DispatchQueue.main.async { BeaconEngine.shared.identity = pubkey }
    }

    Function("start") {
      DispatchQueue.main.async { BeaconEngine.shared.start() }
    }

    Function("stop") {
      DispatchQueue.main.async { BeaconEngine.shared.stop() }
    }

    // Advertising, scanning and connections end inside stop(), on the main queue the engine runs on.
    AsyncFunction("stopConfirmed") { () -> Bool in
      BeaconEngine.shared.stopIdentityScan()
      BeaconEngine.shared.stop()
      return true
    }.runOnQueue(.main)

    Function("startIdentityScan") {
      DispatchQueue.main.async { BeaconEngine.shared.startIdentityScan() }
    }

    Function("stopIdentityScan") {
      DispatchQueue.main.async { BeaconEngine.shared.stopIdentityScan() }
    }

    // iOS has no persistent notification with a Stop action, so the user never stops the beacon outside the app.
    Function("takeStoppedByUser") { false }

    // The engine's only stored flag goes with stop(); its trade notifications go here.
    Function("clearStoredState") {
      DispatchQueue.main.async { BeaconEngine.shared.removeTradeNotifications() }
    }
  }

  func beaconEngine(emitted event: String, data: [String: Any], retain: Bool) {
    if event == "permission", let state = data["state"] as? String {
      permission = state
    }
    guard let name = Self.eventNames[event],
          let json = try? JSONSerialization.data(withJSONObject: data),
          let detail = String(data: json, encoding: .utf8) else {
      return
    }
    sendEvent(name, ["detail": detail])
  }

  private var permission: String {
    get {
      permissionLock.lock()
      defer { permissionLock.unlock() }
      return lastPermission
    }
    set {
      permissionLock.lock()
      lastPermission = newValue
      permissionLock.unlock()
    }
  }

  private static func authorizationState() -> String {
    switch CBManager.authorization {
    case .allowedAlways: return "granted"
    case .denied, .restricted: return "denied"
    default: return "prompt"
    }
  }

  private static func contacts(fromJson json: String) -> [BeaconEngine.Contact] {
    let rows = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [[String: Any]] ?? []
    return rows.compactMap { row in
      guard let pubkey = (row["pubkey"] as? String)?.lowercased(),
            BeaconCodec.unhex(pubkey, length: BeaconCodec.pubkeyBytes) != nil,
            let key = BeaconCodec.unhex(row["beaconKeyHex"] as? String, length: 32) else {
        return nil
      }
      let priority = (row["priority"] as? NSNumber)?.doubleValue ?? 0
      return BeaconEngine.Contact(pubkey: pubkey, key: key, priority: priority, name: row["name"] as? String ?? "")
    }
  }
}
