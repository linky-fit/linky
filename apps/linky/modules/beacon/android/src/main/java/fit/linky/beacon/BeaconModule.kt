package fit.linky.beacon

import android.content.Intent
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.interfaces.permissions.PermissionsResponseListener
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** `LinkyBeacon`: the shell's `window.LinkyNativeBeacon` calls, with its window events as module events. */
class BeaconModule : Module() {
  private val bridge by lazy {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    BeaconBridge(context.applicationContext, { appContext.currentActivity }) { permissions, done ->
      val manager = appContext.permissions
      if (manager == null) done.run()
      else manager.askForPermissions(PermissionsResponseListener { done.run() }, *permissions)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("LinkyBeacon")

    Events(*EVENTS)

    OnCreate {
      BeaconEvents.setSink { eventName, detail -> sendEvent(eventName, mapOf("detail" to detail)) }
      val activity = appContext.currentActivity
      if ((activity as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true) {
        bridge.onResume()
      }
      activity?.intent?.let(::handleIntent)
    }

    OnDestroy { BeaconEvents.setSink(null) }

    OnActivityEntersForeground { bridge.onResume() }

    OnActivityEntersBackground { bridge.onPause() }

    OnNewIntent(::handleIntent)

    Function("getPermissionState") { bridge.permissionState }

    Function("requestPermissions") { bridge.requestPermissions() }

    Function("setKeys") { json: String -> bridge.setKeys(json) }

    Function("setTrade") { trade: String -> bridge.setTrade(trade) }

    Function("setIdentity") { pubkeyHex: String -> bridge.setIdentity(pubkeyHex) }

    Function("start") { bridge.start() }

    Function("stop") { bridge.stop() }

    AsyncFunction("stopConfirmed") { promise: Promise -> bridge.stopConfirmed { off -> promise.resolve(off) } }

    Function("takeStoppedByUser") { bridge.takeStoppedByUser() }

    Function("startIdentityScan") { bridge.startIdentityScan() }

    Function("stopIdentityScan") { bridge.stopIdentityScan() }

    Function("clearStoredState") { bridge.clearStoredState() }
  }

  private fun handleIntent(intent: Intent) = bridge.handleIntent(intent)

  private companion object {
    val EVENTS = arrayOf(
      "linky-beacon-permission",
      "linky-beacon-status",
      "linky-beacon-nearby",
      "linky-beacon-identities",
      "linky-beacon-open-conversation",
    )
  }
}
