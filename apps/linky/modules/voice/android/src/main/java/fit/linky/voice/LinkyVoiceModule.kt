package fit.linky.voice

import android.app.*
import android.content.*
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.telecom.DisconnectCause
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallsManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first

private const val ID = 1342
private const val RING_CHANNEL = "linky_incoming_calls"
private const val CHANNEL = "linky_calls"
private const val FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT

private object Phone {
  var call: Call? = null
  var notify: (() -> Unit)? = null
  val actions = mutableListOf<Map<String, String>>()

  fun emit(kind: String, id: String) {
    if (call?.id != id) return
    actions.add(mapOf("kind" to kind, "id" to id, "wrapId" to ""))
    notify?.invoke()
  }
}

private class Call(val context: Context, val id: String, val name: String, val incoming: Boolean) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val manager = context.getSystemService(NotificationManager::class.java)
  private var controls: CallControlScope? = null
  private var audioPicker: AlertDialog? = null
  private var active = false
  private var answered = false
  private var silenced = false
  var screen: IncomingCall? = null
  var ongoing = false
    private set
  private val service = Intent(context, CallService::class.java).setAction(id)

  fun notification(): Notification {
    val launch = requireNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
    val open = PendingIntent.getActivity(context, 0, launch, FLAGS)
    val answer = PendingIntent.getActivity(context, 0, Intent(context, AnswerCall::class.java).setAction(id), FLAGS)
    val end = PendingIntent.getBroadcast(context, 0, Intent(context, EndCall::class.java).setAction(id), FLAGS)
    val caller = Person.Builder().setName(name).setImportant(true).build()
    val ringing = incoming && !ongoing
    val style = if (ringing) NotificationCompat.CallStyle.forIncomingCall(caller, end, answer)
      else NotificationCompat.CallStyle.forOngoingCall(caller, end)
    return NotificationCompat.Builder(context, if (ringing) RING_CHANNEL else CHANNEL)
      .setSmallIcon(context.applicationInfo.icon)
      .setContentIntent(open)
      .apply {
        if (ringing) {
          val show = Intent(context, IncomingCall::class.java).setAction(id)
          setFullScreenIntent(PendingIntent.getActivity(context, 0, show, FLAGS), true)
        }
      }
      .setStyle(style)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(!ringing || silenced)
      .setTimeoutAfter(if (ringing) 30000 else 0)
      .build().apply { if (ringing && !silenced) flags = flags or Notification.FLAG_INSISTENT }
  }

  fun start() {
    if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Linky", NotificationManager.IMPORTANCE_HIGH))
      manager.createNotificationChannel(NotificationChannel(RING_CHANNEL, "Linky · ☎", NotificationManager.IMPORTANCE_HIGH).apply {
        enableVibration(true)
        setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
          AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())
      })
    }
    if (incoming) manager.notify(ID, notification())
    if (Build.VERSION.SDK_INT < 26) return
    scope.launch {
      try {
        val telecom = CallsManager(context)
        telecom.registerAppWithTelecom(CallsManager.CAPABILITY_BASELINE)
        val attributes = CallAttributesCompat(
          displayName = name,
          address = Uri.fromParts("sip", id, null),
          direction = if (incoming) CallAttributesCompat.DIRECTION_INCOMING else CallAttributesCompat.DIRECTION_OUTGOING,
          callType = CallAttributesCompat.CALL_TYPE_AUDIO_CALL,
          callCapabilities = 0
        )
        telecom.addCall(attributes, {
          answered = true
          silence()
          Phone.emit("answer", id)
        }, { Phone.emit("end", id) }, {}, { Phone.emit("end", id) }) {
          controls = this
          if (active) activate()
          scope.launch {
            isMuted.distinctUntilChanged().collect { Phone.emit(if (it) "mute" else "unmute", id) }
          }
        }
      } catch (_: Exception) {
        // Some devices provide no Telecom service. CallStyle still owns the controls.
      }
    }
  }

  fun silence() {
    if (!incoming || ongoing || silenced) return
    silenced = true
    manager.notify(ID, notification())
  }

  fun chooseAudio(activity: Activity) {
    val control = controls ?: return
    scope.launch {
      val endpoints = control.availableEndpoints.first()
      if (!activity.isFinishing && !activity.isDestroyed) {
        runCatching { audioPicker?.dismiss() }
        audioPicker = AlertDialog.Builder(activity).setItems(endpoints.map { it.name }.toTypedArray()) { _, index ->
          scope.launch { control.requestEndpointChange(endpoints[index]) }
        }.setOnDismissListener { if (audioPicker === it) audioPicker = null }.show()
      }
    }
  }

  private fun activate() {
    val control = controls ?: return
    scope.launch {
      if (!incoming) control.setActive()
      else if (!answered) control.answer(CallAttributesCompat.CALL_TYPE_AUDIO_CALL)
    }
  }

  fun show(phase: String) {
    if (!ongoing && phase != "incoming" && phase != "microphone") {
      ongoing = true
      screen?.finish()
      if (incoming) manager.cancel(ID)
      context.startService(service)
    }
    if (!active && (phase == "connected" || (incoming && phase == "connecting"))) {
      active = true
      activate()
    }
  }

  fun end() {
    screen?.finish()
    runCatching { audioPicker?.dismiss() }
    Phone.call = null
    manager.cancel(ID)
    context.stopService(service)
    scope.launch {
      try { controls?.disconnect(DisconnectCause(DisconnectCause.LOCAL)) }
      finally { scope.cancel() }
    }
  }
}

class CallService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val call = Phone.call
    if (call != null && call.id == intent?.action) startForeground(ID, call.notification())
    else stopSelfResult(startId)
    return START_NOT_STICKY
  }
}

// Keep the app and its navigation stack behind the keyguard.
class IncomingCall : Activity() {
  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    val call = Phone.call
    if (call == null || call.id != intent.action || call.ongoing) {
      finish()
      return
    }
    call.screen = this
    val notification = call.notification()
    val content = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
    }
    content.addView(TextView(this).apply {
      text = "Linky"
      textSize = 18f
      gravity = Gravity.CENTER
    }, LinearLayout.LayoutParams(-1, 0, 1f))
    content.addView(TextView(this).apply {
      text = call.name
      textSize = 34f
      maxLines = 3
      gravity = Gravity.CENTER
    }, LinearLayout.LayoutParams(-1, 0, 2f))
    val actions = LinearLayout(this).apply { gravity = Gravity.CENTER }
    for (action in notification.actions) {
      actions.addView(Button(this).apply {
        text = action.title
        setOnClickListener {
          if (Phone.call === call && !call.ongoing) action.actionIntent.send()
          finish()
        }
      }, LinearLayout.LayoutParams(0, -2, 1f))
    }
    content.addView(actions, LinearLayout.LayoutParams(-1, 0, 1f))
    setContentView(content)
  }

  override fun onDestroy() {
    Phone.call?.takeIf { it.screen === this }?.screen = null
    super.onDestroy()
  }
}

class AnswerCall : Activity() {
  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    val call = Phone.call
    if (call != null && call.id == intent.action) {
      call.silence()
      packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it) }
      Phone.emit("answer", call.id)
    }
    finish()
  }
}

class EndCall : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    intent.action?.let { Phone.emit("end", it) }
  }
}

class LinkyVoiceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LinkyVoice")
    Events("onAction", "onToken")
    OnStartObserving { Phone.notify = { sendEvent("onAction") } }
    OnStopObserving { Phone.notify = null }
    AsyncFunction("chooseAudio") {
      appContext.currentActivity?.let { Phone.call?.chooseAudio(it) }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("token") { null as String? }
    AsyncFunction("drain") {
      Phone.actions.toList().also { Phone.actions.clear() }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("show") { id: String, name: String, phase: String, incoming: Boolean, _: Boolean ->
      if (Phone.call == null) {
        val call = Call(requireNotNull(appContext.reactContext).applicationContext, id, name, incoming)
        Phone.call = call
        call.start()
      }
      Phone.call?.takeIf { it.id == id }?.show(phase)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("end") { id: String ->
      Phone.call?.takeIf { it.id == id }?.end()
    }.runOnQueue(Queues.MAIN)
  }
}
