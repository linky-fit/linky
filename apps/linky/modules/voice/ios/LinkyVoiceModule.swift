import AVFoundation
import CallKit
import Expo
import EXUpdates
import React
import PushKit
import LinkyDistribution

public class VoiceAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    Task { @MainActor in
      let source = await LinkyDistributionModule.current.value
      let allowed = Bundle.main.object(forInfoDictionaryKey: "LinkyVoiceDistributions") as? [String]
      if allowed?.contains(source) == true { Voice.shared.register() }
      else { Voice.shared.disable() }
    }
    return true
  }
}

private final class Voice: NSObject, CXProviderDelegate, PKPushRegistryDelegate {
  static let shared = Voice()
  let registry = PKPushRegistry(queue: .main)
  lazy var controller = CXCallController()
  lazy var provider: CXProvider = {
    let config = CXProviderConfiguration()
    config.maximumCallGroups = 1
    config.maximumCallsPerCallGroup = 1
    config.supportedHandleTypes = [.generic]
    config.includesCallsInRecents = false
    return CXProvider(configuration: config)
  }()
  var notify: ((String) -> Void)?
  var token: String? {
    registry.pushToken(for: .voIP)?.map { String(format: "%02x", $0) }.joined()
  }
  var verificationTask: UIBackgroundTaskIdentifier = .invalid

  func finishVerification() {
    guard verificationTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(verificationTask)
    verificationTask = .invalid
  }
  var events: [[String: String]] = []
  var current: UUID?
  var pendingAnswer: CXAnswerCallAction?
  var started = false
  var muted = false
  var answered = false
  var ringing = false
  var audioActive = false
  var ringback: AVAudioEngine?

  func updateRingback() {
    guard ringing && audioActive else {
      ringback?.stop()
      ringback = nil
      return
    }
    guard ringback == nil,
          let format = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1),
          let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 64000),
          let samples = buffer.floatChannelData?[0] else { return }
    buffer.frameLength = buffer.frameCapacity
    // One second of 425 Hz followed by three seconds of silence.
    for i in 0..<64000 {
      samples[i] = i < 16000 ? 0.1 * sin(2 * Float.pi * 425 * Float(i) / 16000) : 0
    }
    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: format)
    player.scheduleBuffer(buffer, at: nil, options: .loops)
    do {
      try engine.start()
      player.play()
      ringback = engine
    } catch { engine.stop() }
  }

  private var disabled = false

  func disable() {
    guard !disabled else { return }
    disabled = true
    registry.delegate = self
    registry.desiredPushTypes = []
    if let id = current { end(id, .failed) }
    events.removeAll()
  }

  func register() {
    guard !disabled else { return }
    provider.setDelegate(self, queue: .main)
    registry.delegate = self
    registry.desiredPushTypes = [.voIP]
  }

  func emit(_ kind: String, _ id: UUID? = nil, _ wrap: String = "") {
    if kind == "token" { notify?("onToken"); return }
    events.append(["kind":kind, "id":id?.uuidString.lowercased() ?? "", "wrapId":wrap])
    notify?("onAction")
  }

  func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
    emit("token")
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    emit("token")
  }

  #if compiler(>=6.3)
  @available(iOS 26.4, *)
  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingVoIPPushWith payload: PKPushPayload,
                    metadata: PKVoIPPushMetadata, withCompletionHandler completion: @escaping () -> Void) {
    if disabled && !metadata.mustReport { completion(); return }
    pushRegistry(registry, didReceiveIncomingPushWith: payload, for: .voIP, completion: completion)
  }
  #endif

  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload,
                    for type: PKPushType, completion: @escaping () -> Void) {
    let body = payload.dictionaryPayload
    let id = UUID(uuidString: body["callId"] as? String ?? "") ?? UUID()
    let wrap = body["wrapId"] as? String ?? ""
    // Report required stale pushes to CallKit immediately and end them without waking JS.
    let available = !disabled && current == nil
    if available { current = id }
    provider.reportNewIncomingCall(with: id, update: update("Linky")) { error in
      DispatchQueue.main.async {
        defer { completion() }
        guard available else {
          if error == nil && self.current != id {
            self.provider.reportCall(with: id, endedAt: Date(), reason: .failed)
          }
          return
        }
        guard self.current == id else { return }
        guard error == nil else { self.reset(); return }
        self.verificationTask = UIApplication.shared.beginBackgroundTask(withName: "Verify incoming call") {
          self.finishVerification()
        }
        self.emit("wake", id, wrap)
        self.wakeReactNative()
        self.expire(id)
      }
    }
  }

  func update(_ name: String) -> CXCallUpdate {
    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: name)
    update.localizedCallerName = name
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsDTMF = false
    return update
  }

  func expire(_ id: UUID) {
    DispatchQueue.main.asyncAfter(deadline: .now()+30) {
      if self.current == id && !self.started {
        self.end(id, .unanswered)
        self.emit("dismiss", id)
      }
    }
  }

  func request(_ action: CXCallAction) {
    controller.request(CXTransaction(action: action)) { error in
      guard error != nil else { return }
      DispatchQueue.main.async {
        if self.current == action.callUUID {
          self.end(action.callUUID, .failed)
          self.emit("dismiss", action.callUUID)
        }
      }
    }
  }

  func show(_ id: UUID, _ name: String, _ phase: String, _ incoming: Bool, _ mute: Bool) {
    guard !disabled else { return }
    if current == nil {
      current = id
      if incoming {
        expire(id)
        provider.reportNewIncomingCall(with: id, update: update(name)) { error in
          if error != nil {
            DispatchQueue.main.async {
              if self.current == id { self.reset(); self.emit("dismiss", id) }
            }
          }
        }
      } else {
        request(CXStartCallAction(call: id, handle: CXHandle(type: .generic, value: name)))
      }
    }
    guard current == id else { return }
    ringing = !incoming && phase == "ringing"
    updateRingback()
    finishVerification()
    provider.reportCall(with: id, updated: update(name))
    if incoming && phase == "connecting" && !started {
      started = true
      if !answered { request(CXAnswerCallAction(call: id)) }
      pendingAnswer?.fulfill()
      pendingAnswer = nil
    }
    if phase == "connected" && !incoming && !started {
      started = true
      provider.reportOutgoingCall(with: id, connectedAt: Date())
    }
    if muted != mute {
      muted = mute
      request(CXSetMutedCallAction(call: id, muted: mute))
    }
  }

  func reset() {
    ringing = false
    updateRingback()
    finishVerification()
    pendingAnswer?.fail()
    pendingAnswer = nil
    current = nil
    started = false
    answered = false
    muted = false
  }

  func end(_ id: UUID, _ reason: CXCallEndedReason) {
    guard current == id else { return }
    provider.reportCall(with: id, endedAt: Date(), reason: reason)
    reset()
  }

  func providerDidReset(_ provider: CXProvider) {
    if let id = current { emit("end", id) }
    reset()
  }

  func configureAudio() {
    try? AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP])
  }

  func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    guard current == action.callUUID else { action.fail(); return }
    configureAudio()
    provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: Date())
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    guard current == action.callUUID else { action.fail(); return }
    configureAudio()
    answered = true
    if started { action.fulfill() }
    else { pendingAnswer = action; emit("answer", action.callUUID) }
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    if current == action.callUUID { reset(); emit("end", action.callUUID) }
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    muted = action.isMuted
    emit(muted ? "mute" : "unmute", action.callUUID)
    action.fulfill()
  }

  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    audioActive = true
    updateRingback()
    emit("activate")
  }
  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    audioActive = false
    updateRingback()
    emit("deactivate")
  }
}

// PushKit can launch the app before Expo connects its first scene.
extension Voice: AppControllerDelegate {
  func wakeReactNative() {
    guard let app = UIApplication.shared.delegate as? ExpoReactNativeFactoryProvider,
          app.window == nil, let factory = app.reactNativeFactory else { return }
    AppController.initializeWithoutStarting()
    let updates = AppController.sharedInstance
    if updates.isActiveController {
      guard !updates.isStarted else { return }
      updates.delegate = self
      updates.start()
    } else {
      startHost(factory)
    }
  }

  func appController(_ controller: AppControllerInterface, didStartWithSuccess success: Bool) {
    guard let app = UIApplication.shared.delegate as? ExpoReactNativeFactoryProvider,
          let factory = app.reactNativeFactory else { return }
    guard app.window != nil else { return startHost(factory) }

    // Only a scene that attached before bundle selection needs Expo's deferred root replaced.
    guard factory.rootViewFactory.value(forKey: "reactHost") == nil else { return }
    for case let handler as ExpoUpdatesReactDelegateHandler in ExpoAppDelegateSubscriberRepository.reactDelegateHandlers {
      handler.appController(controller, didStartWithSuccess: success)
    }
  }

  private func startHost(_ factory: RCTReactNativeFactory) {
    // React Native's default dev menu configuration is nil in Release.
    factory.rootViewFactory.initializeReactHost(launchOptions: nil, bundleConfiguration: factory.bundleConfiguration,
      devMenuConfiguration: factory.devMenuConfiguration ?? RCTDevMenuConfiguration.default() ?? RCTDevMenuConfiguration())
  }
}

public class LinkyVoiceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LinkyVoice")
    Events("onAction", "onToken")
    OnStartObserving { Voice.shared.notify = { [weak self] in self?.sendEvent($0) } }
    OnStopObserving { Voice.shared.notify = nil }
    AsyncFunction("disable") { Voice.shared.disable() }.runOnQueue(.main)
    AsyncFunction("drain") { () -> [[String:String]] in
      defer { Voice.shared.events.removeAll() }
      return Voice.shared.events
    }.runOnQueue(.main)
    AsyncFunction("chooseAudio") {
      let session = AVAudioSession.sharedInstance()
      let speaker = session.currentRoute.outputs.contains { $0.portType == .builtInSpeaker }
      try? session.overrideOutputAudioPort(speaker ? .none : .speaker)
    }.runOnQueue(.main)
    AsyncFunction("token") { () -> String? in Voice.shared.token }.runOnQueue(.main)
    AsyncFunction("show") { (id: String, name: String, phase: String, incoming: Bool, muted: Bool) in
      // Simulators have no system in-call UI and CallKit immediately disconnects the call.
      #if !targetEnvironment(simulator)
      if let uuid = UUID(uuidString: id) { Voice.shared.show(uuid, name, phase, incoming, muted) }
      #endif
    }.runOnQueue(.main)
    AsyncFunction("end") { (id: String) in
      if let uuid = UUID(uuidString: id) { Voice.shared.end(uuid, .remoteEnded) }
    }.runOnQueue(.main)
  }
}
