package fit.linky.amber

import android.app.Activity
import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val AMBER = "com.greenart7c3.nostrsigner"
private const val CONNECT = 48277

class AmberModule : Module() {
  private var pending: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("LinkyAmber")

    AsyncFunction("connect") { permissions: String, promise: Promise ->
      check(pending == null)
      val activity = checkNotNull(appContext.currentActivity)
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse("nostrsigner:")).apply {
        setPackage(AMBER)
        putExtra("type", "get_public_key")
        putExtra("permissions", permissions)
      }
      activity.startActivityForResult(intent, CONNECT)
      pending = promise
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, result ->
      if (result.requestCode == CONNECT) {
        val promise = pending
        pending = null
        val data = result.data
        val accepted = result.resultCode == Activity.RESULT_OK &&
          data?.getStringExtra("package") == AMBER &&
          !data.getBooleanExtra("rejected", false)
        promise?.resolve(if (accepted) data?.getStringExtra("result") else null)
      }
    }

    AsyncFunction("request") { method: String, payload: String, peer: String, user: String ->
      require(method in setOf("SIGN_EVENT", "NIP44_ENCRYPT", "NIP44_DECRYPT"))
      val context = checkNotNull(appContext.reactContext)
      val authority = "$AMBER.$method"
      check(context.packageManager.resolveContentProvider(authority, 0)?.packageName == AMBER)
      // NIP-55 passes its arguments in the projection, in this order.
      context.contentResolver.query(Uri.parse("content://$authority"), arrayOf(payload, peer, user), null, null, null)?.use {
        if (it.getColumnIndex("rejected") >= 0 || !it.moveToFirst()) null
        else it.getString(it.getColumnIndexOrThrow("result"))
      }
    }
  }
}
