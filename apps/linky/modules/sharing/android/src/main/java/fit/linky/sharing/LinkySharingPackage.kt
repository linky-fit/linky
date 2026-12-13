package fit.linky.sharing

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import java.util.concurrent.atomic.AtomicReference

internal const val OPEN_CONVERSATION = "fit.linky.OPEN_CONVERSATION"

class LinkySharingPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context) = listOf(IncomingShare)
}

object IncomingShare : ReactActivityLifecycleListener {
  val pending = AtomicReference<Intent>()
  var notify: (() -> Unit)? = null

  override fun onCreate(activity: Activity?, savedInstanceState: Bundle?) {
    if (savedInstanceState == null) activity?.intent?.let(::receive)
  }

  override fun onNewIntent(intent: Intent?): Boolean {
    intent?.let(::receive)
    return false
  }

  private fun receive(intent: Intent) {
    if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE && intent.action != OPEN_CONVERSATION) return
    pending.set(Intent(intent))
    notify?.invoke()
  }
}
