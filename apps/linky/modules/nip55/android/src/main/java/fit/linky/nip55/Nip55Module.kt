package fit.linky.nip55

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest

private const val CONNECT = 48277
private val methods = setOf("SIGN_EVENT", "NIP44_ENCRYPT", "NIP44_DECRYPT")
private fun signerIntent() = Intent(Intent.ACTION_VIEW, Uri.parse("nostrsigner:"))

// GET_SIGNATURES returns the original certificate across signing key rotations.
@Suppress("DEPRECATION")
private fun PackageManager.certificate(name: String): String {
  val signature = checkNotNull(getPackageInfo(name, PackageManager.GET_SIGNATURES).signatures).single()
  return Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(signature.toByteArray()), Base64.NO_WRAP)
}

class Nip55Module : Module() {
  private var pending: Pair<String, Promise>? = null

  override fun definition() = ModuleDefinition {
    Name("LinkyNip55")

    AsyncFunction("signers") {
      val pm = checkNotNull(appContext.reactContext).packageManager
      pm.queryIntentActivities(signerIntent(), PackageManager.MATCH_DEFAULT_ONLY)
        .distinctBy { it.activityInfo.packageName }
        .mapNotNull { activity ->
          val name = activity.activityInfo.packageName
          if (!activity.activityInfo.exported || !methods.all {
              pm.resolveContentProvider("$name.$it", 0)?.let { provider ->
                provider.exported && provider.packageName == name
              } == true
            }) return@mapNotNull null
          val certificate = runCatching { pm.certificate(name) }.getOrNull() ?: return@mapNotNull null
          mapOf("packageName" to name, "label" to activity.loadLabel(pm).toString(), "certificate" to certificate)
        }
    }

    AsyncFunction("connect") { name: String, certificate: String, permissions: String, promise: Promise ->
      check(pending == null)
      val activity = checkNotNull(appContext.currentActivity)
      check(activity.packageManager.certificate(name) == certificate)
      val intent = signerIntent().apply {
        setPackage(name)
        putExtra("type", "get_public_key")
        putExtra("permissions", permissions)
      }
      activity.startActivityForResult(intent, CONNECT)
      pending = name to promise
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, result ->
      if (result.requestCode == CONNECT) {
        val (name, promise) = pending ?: return@OnActivityResult
        pending = null
        val data = result.data
        when {
          result.resultCode != Activity.RESULT_OK || data?.getBooleanExtra("rejected", false) == true ->
            promise.resolve(null)
          data?.getStringExtra("package") != name || data.getStringExtra("result").isNullOrEmpty() ->
            promise.reject("INVALID_SIGNER", "Unexpected signer response", null)
          else -> promise.resolve(data.getStringExtra("result"))
        }
      }
    }

    AsyncFunction("request") { name: String, certificate: String, method: String, payload: String, peer: String, user: String ->
      require(method in methods)
      val context = checkNotNull(appContext.reactContext)
      val authority = "$name.$method"
      check(context.packageManager.resolveContentProvider(authority, 0)?.packageName == name)
      check(context.packageManager.certificate(name) == certificate)
      // NIP-55 passes its arguments in the projection, in this order.
      context.contentResolver.query(Uri.parse("content://$authority"), arrayOf(payload, peer, user), null, null, null)?.use {
        if (it.getColumnIndex("rejected") >= 0 || !it.moveToFirst()) null
        else it.getString(it.getColumnIndexOrThrow("result"))
      }
    }
  }
}
