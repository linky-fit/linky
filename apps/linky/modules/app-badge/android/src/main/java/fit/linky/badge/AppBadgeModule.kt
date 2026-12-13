package fit.linky.badge

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import me.leolin.shortcutbadger.ShortcutBadger

// Expo's setBadgeCountAsync(0) cancels every notification, including payment reminders.
class AppBadgeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LinkyAppBadge")

    AsyncFunction("setCount") { count: Int ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      ShortcutBadger.applyCount(context.applicationContext, count)
    }
  }
}
