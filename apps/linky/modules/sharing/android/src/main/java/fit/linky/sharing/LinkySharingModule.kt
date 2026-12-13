package fit.linky.sharing

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class LinkySharingModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LinkySharing")
    Events("onShare")
    OnStartObserving { IncomingShare.notify = { sendEvent("onShare") } }
    OnStopObserving { IncomingShare.notify = null }
    Function("discard") { IncomingShare.pending.set(null) }
    AsyncFunction("takeShare") {
      val intent = IncomingShare.pending.getAndSet(null) ?: return@AsyncFunction null
      readShare(requireNotNull(appContext.reactContext), intent)
    }
    AsyncFunction("syncSuggestions") { targets: List<Map<String, String>> ->
      if (Build.VERSION.SDK_INT >= 29) syncSuggestions(requireNotNull(appContext.reactContext), targets)
    }
  }
}

@android.annotation.TargetApi(29)
private fun syncSuggestions(context: Context, targets: List<Map<String, String>>) {
  val manager = context.getSystemService(ShortcutManager::class.java)
  val launch = requireNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
  val shortcuts = targets.take(manager.maxShortcutCountPerActivity).mapIndexed { rank, target ->
    val id = target.getValue("id")
    ShortcutInfo.Builder(context, id)
      .setShortLabel(target.getValue("name"))
      .setIcon(Icon.createWithResource(context, context.applicationInfo.icon))
      .setCategories(setOf("fit.linky.SHARE"))
      .setLongLived(true)
      .setRank(rank)
      .setIntent(Intent(launch).setAction(OPEN_CONVERSATION).putExtra(Intent.EXTRA_SHORTCUT_ID, id))
      .build()
  }
  val old = manager.dynamicShortcuts.map { it.id } - shortcuts.map { it.id }.toSet()
  if (old.isNotEmpty()) {
    if (Build.VERSION.SDK_INT >= 30) manager.removeLongLivedShortcuts(old)
    else manager.removeDynamicShortcuts(old)
  }
  if (shortcuts.isNotEmpty()) check(manager.setDynamicShortcuts(shortcuts))
}

@Suppress("DEPRECATION")
private fun readShare(context: Context, intent: Intent): Map<String, Any?> {
  if (intent.action == OPEN_CONVERSATION)
    return mapOf("target" to intent.getStringExtra(Intent.EXTRA_SHORTCUT_ID), "text" to "", "files" to emptyList<String>())
  val streams = if (intent.action == Intent.ACTION_SEND_MULTIPLE)
    intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
  else listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
  require(streams.size <= 10)
  val copies = mutableListOf<File>()
  try {
    val resolver = context.contentResolver
    val files = streams.map { uri ->
      val authority = requireNotNull(uri.authority).substringAfterLast('@')
      require(uri.scheme == "content" && !authority.startsWith(context.packageName + "."))
      val type = requireNotNull(resolver.getType(uri))
      val pdf = type == "application/pdf"
      require(pdf || type.startsWith("image/"))
      val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
      }
      val directory = File(context.cacheDir, "linky-shares").apply { mkdirs() }
      val copy = File.createTempFile("share", if (pdf) ".pdf" else ".image", directory)
      copies.add(copy)
      val limit = (if (pdf) 2 else 20) * 1024 * 1024
      requireNotNull(resolver.openInputStream(uri)).use { input ->
        copy.outputStream().use { output ->
          val buffer = ByteArray(32768)
          var size = 0
          while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            size += count
            require(size <= limit)
            output.write(buffer, 0, count)
          }
          require(size > 0)
        }
      }
      mapOf("type" to type, "name" to name, "uri" to Uri.fromFile(copy).toString(), "size" to copy.length())
    }
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
    require(text.isNotBlank() || files.isNotEmpty())
    return mapOf("text" to text, "files" to files, "target" to intent.getStringExtra(Intent.EXTRA_SHORTCUT_ID))
  } catch (error: Exception) {
    copies.forEach { it.delete() }
    throw error
  }
}
