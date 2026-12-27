package fit.linky.voice

import android.app.*
import android.content.*
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Picture
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.Settings
import android.telecom.DisconnectCause
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.graphics.drawable.IconCompat
import androidx.core.graphics.drawable.RoundedBitmapDrawableFactory
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallsManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first

private const val ID = 1342
private const val RING_CHANNEL = "linky_incoming_voice"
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

private class IncomingRinger(private val context: Context) {
  private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build()
  private var player: MediaPlayer? = null
  private var vibrator: Vibrator? = null

  fun start(channel: NotificationChannel?) {
    val audio = context.getSystemService(AudioManager::class.java)
    val mode = audio.ringerMode
    if (mode == AudioManager.RINGER_MODE_SILENT) return
    val notifications = context.getSystemService(NotificationManager::class.java)
    if (!notifications.areNotificationsEnabled() ||
      notifications.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL) return
    if (channel != null && channel.importance < NotificationManager.IMPORTANCE_DEFAULT) return

    runCatching {
      val pattern = longArrayOf(0, 1000, 1000)
      vibrator = context.getSystemService(Vibrator::class.java).also {
        when {
          Build.VERSION.SDK_INT >= 33 -> it.vibrate(VibrationEffect.createWaveform(pattern, 1),
            VibrationAttributes.createForUsage(VibrationAttributes.USAGE_RINGTONE))
          Build.VERSION.SDK_INT >= 26 -> it.vibrate(VibrationEffect.createWaveform(pattern, 1), attributes)
          else -> it.vibrate(pattern, 1, attributes)
        }
      }
    }
    if (audio.mode != AudioManager.MODE_NORMAL || mode != AudioManager.RINGER_MODE_NORMAL ||
      audio.getStreamVolume(AudioManager.STREAM_RING) == 0 ||
      channel?.sound != null) return
    runCatching {
      if (RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_RINGTONE) == null) return
      val tone = MediaPlayer()
      player = tone
      tone.setAudioAttributes(attributes)
      tone.setDataSource(context, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
      tone.isLooping = true
      tone.setOnPreparedListener { if (player === it) it.start() }
      tone.prepareAsync()
    }.onFailure { releasePlayer() }
  }

  private fun releasePlayer() {
    player?.release()
    player = null
  }

  fun stop() {
    releasePlayer()
    vibrator?.cancel()
    vibrator = null
  }
}

private fun avatarFile(context: Context, key: String): File {
  require(key.matches(Regex("[a-f0-9]{16}")))
  return File(context.cacheDir, "voice-$key.png")
}

private class Call(val context: Context, val id: String, val name: String, val incoming: Boolean) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val manager = context.getSystemService(NotificationManager::class.java)
  private val ringer = IncomingRinger(context)
  private var ringback: ToneGenerator? = null
  private var controls: CallControlScope? = null
  private var audioPicker: AlertDialog? = null
  private var active = false
  private var answered = false
  var screen: IncomingCall? = null
  var avatar: Bitmap? = null
    private set
  var ongoing = false
    private set
  private val service = Intent(context, CallService::class.java).setAction(id)

  val answer = PendingIntent.getActivity(context, 0, Intent(context, AnswerCall::class.java).setAction(id), FLAGS)

  fun notification(): Notification {
    val ringing = incoming && !ongoing
    val launch = requireNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
    val open = PendingIntent.getActivity(context, 0, launch, FLAGS)
    val end = PendingIntent.getBroadcast(context, 0, Intent(context, EndCall::class.java).setAction(id), FLAGS)
    val caller = Person.Builder().setName(name).setImportant(true).apply {
      avatar?.let { setIcon(IconCompat.createWithBitmap(it)) }
    }.build()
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
      .setSilent(!ringing)
      .setTimeoutAfter(if (ringing) 30000 else 0)
      .build()
  }

  fun start(avatarKey: String) {
    val file = avatarFile(context, avatarKey)
    if (file.exists()) avatar = BitmapFactory.decodeFile(file.path)
    if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Linky", NotificationManager.IMPORTANCE_HIGH))
      manager.deleteNotificationChannel("linky_ringing_calls")
      manager.deleteNotificationChannel("linky_incoming_calls")
      manager.createNotificationChannel(NotificationChannel(RING_CHANNEL, "Linky · ☎", NotificationManager.IMPORTANCE_HIGH).apply {
        setSound(null, null)
        enableVibration(false)
      })
    }
    if (incoming) {
      try { manager.notify(ID, notification()) }
      catch (_: RuntimeException) { Phone.emit("dismiss", id); return }
      ringer.start(if (Build.VERSION.SDK_INT >= 26) manager.getNotificationChannel(RING_CHANNEL) else null)
      scope.launch {
        delay(30000)
        silence()
      }
    }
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
          openForAnswer()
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

  fun openForAnswer() {
    silence()
    if (Phone.call !== this || ongoing) return
    context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { context.startActivity(it) }
    Phone.emit("answer", id)
  }

  fun silence() {
    ringer.stop()
    ringback?.release()
    ringback = null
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
    if (!incoming && phase == "ringing") {
      if (ringback == null) runCatching {
        ringback = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 60)
        ringback?.startTone(ToneGenerator.TONE_SUP_RINGTONE)
      }
    } else if (phase != "incoming") silence()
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
    silence()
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
    if (Build.VERSION.SDK_INT < 27) {
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
    call.screen = this
    val unit = resources.displayMetrics.density
    val inset = (24 * unit).toInt()
    val content = LinearLayout(this).apply {
      setBackgroundColor(0xff102323.toInt())
      setPadding(inset, inset, inset, inset)
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
    }
    content.addView(TextView(this).apply {
      text = "Linky"
      setTextColor(0xff9edcd2.toInt())
      textSize = 18f
      gravity = Gravity.CENTER
    }, LinearLayout.LayoutParams(-1, 0, 1f))
    content.addView(TextView(this).apply {
      val photo = call.avatar
      if (photo != null) {
        background = RoundedBitmapDrawableFactory.create(resources, photo).apply { isCircular = true }
      } else {
        text = call.name.substring(0, call.name.offsetByCodePoints(0, 1)).uppercase()
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(0xff20514d.toInt())
        }
      }
      textSize = 46f
      setTextColor(0xffa4ede1.toInt())
      gravity = Gravity.CENTER
    }, (112 * unit).toInt(), (112 * unit).toInt())
    content.addView(TextView(this).apply {
      setPadding(0, inset, 0, 0)
      setTextColor(Color.WHITE)
      text = call.name
      textSize = 34f
      maxLines = 3
      gravity = Gravity.CENTER_HORIZONTAL
    }, LinearLayout.LayoutParams(-1, 0, 2f))
    val actions = LinearLayout(this).apply { gravity = Gravity.CENTER }
    for (action in call.notification().actions) {
      actions.addView(Button(this).apply {
        text = action.title.toString()
        isAllCaps = false
        setTextColor(Color.WHITE)
        textSize = 17f
        background = GradientDrawable().apply {
          cornerRadius = 32 * unit
          setColor(if (action.actionIntent == call.answer) 0xff08786b.toInt() else 0xffc33345.toInt())
        }
        setOnClickListener {
          if (Phone.call === call && !call.ongoing) action.actionIntent.send()
          if (action.actionIntent != call.answer) finish()
        }
      }, LinearLayout.LayoutParams(0, (60 * unit).toInt(), 1f).apply {
        setMargins(inset / 3, 0, inset / 3, 0)
      })
    }
    content.addView(actions, LinearLayout.LayoutParams(-1, 0, 1f))
    setContentView(content)
  }

  // Android may consume the volume key down event while Telecom is ringing.
  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN || event.keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
      Phone.call?.takeIf { it.screen === this }?.silence()
      return true
    }
    return super.dispatchKeyEvent(event)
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
    if (call == null || call.id != intent.action || call.ongoing) {
      finish()
      return
    }
    val keyguard = getSystemService(KeyguardManager::class.java)
    if (Build.VERSION.SDK_INT >= 26 && keyguard.isKeyguardLocked) {
      keyguard.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
        override fun onDismissSucceeded() {
          call.openForAnswer()
          finish()
        }
        override fun onDismissCancelled() = finish()
        override fun onDismissError() = finish()
      })
    } else {
      call.openForAnswer()
      finish()
    }
  }
}

class EndCall : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val call = Phone.call?.takeIf { it.id == intent.action } ?: return
    call.silence()
    Phone.emit("end", call.id)
  }
}

class LinkyVoiceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LinkyVoice")
    Events("onAction", "onToken")
    OnStartObserving { Phone.notify = { sendEvent("onAction") } }
    OnStopObserving { Phone.notify = null }
    AsyncFunction("canShowFullScreen") {
      val context = requireNotNull(appContext.reactContext)
      Build.VERSION.SDK_INT < 34 ||
        context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()
    }
    AsyncFunction("openCallAccess") {
      val activity = requireNotNull(appContext.currentActivity)
      activity.startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
        Uri.parse("package:" + activity.packageName)))
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("chooseAudio") {
      appContext.currentActivity?.let { Phone.call?.chooseAudio(it) }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("token") { null as String? }
    AsyncFunction("drain") {
      Phone.actions.toList().also { Phone.actions.clear() }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("cacheAvatar") { view: View, key: String ->
      val file = avatarFile(view.context, key)
      if (view.width > 0 && view.height > 0 && !file.exists()) {
        // A software canvas cannot draw Glide's hardware bitmaps.
        val picture = Picture()
        val canvas = picture.beginRecording(160, 160)
        canvas.scale(160f / view.width, 160f / view.height)
        view.draw(canvas)
        picture.endRecording()
        appContext.backgroundCoroutineScope.launch(Dispatchers.IO) {
          runCatching {
            val image = if (Build.VERSION.SDK_INT >= 28) Bitmap.createBitmap(picture)
            else Bitmap.createBitmap(160, 160, Bitmap.Config.ARGB_8888).also { Canvas(it).drawPicture(picture) }
            val temp = File.createTempFile("avatar", ".png", file.parentFile)
            try {
              if (temp.outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }) {
                temp.renameTo(file)
              }
            } finally {
              temp.delete()
            }
          }
        }
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("show") { id: String, name: String, phase: String, incoming: Boolean, _: Boolean, avatar: String ->
      if (Phone.call == null) {
        val call = Call(requireNotNull(appContext.reactContext).applicationContext, id, name, incoming)
        Phone.call = call
        call.start(avatar)
      }
      Phone.call?.takeIf { it.id == id }?.show(phase)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("end") { id: String ->
      Phone.call?.takeIf { it.id == id }?.end()
    }.runOnQueue(Queues.MAIN)
  }
}
