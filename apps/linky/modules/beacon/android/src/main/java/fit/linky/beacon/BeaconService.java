package fit.linky.beacon;

import android.annotation.SuppressLint;
import android.app.ForegroundServiceStartNotAllowedException;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertisingSet;
import android.bluetooth.le.AdvertisingSetCallback;
import android.bluetooth.le.AdvertisingSetParameters;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import androidx.annotation.RequiresApi;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

/**
 * Advertises the contact set (and the identity set while the app is on screen), scans for contacts' beacons and
 * exchanges contact packets with non-Android Linky phones through {@link BeaconGatt}.
 */
@RequiresApi(31)
@SuppressLint("MissingPermission")
public final class BeaconService extends Service {
	static final String EVENT_STATUS = "linky-beacon-status";
	static final String EVENT_NEARBY = "linky-beacon-nearby";
	static final String EXTRA_OPEN_PUBKEY = "linky_beacon_open_pubkey";
	static final String PREFS_NAME = "linky.beacon";
	/** Set by the notification's Stop action, so the app turns the switch off even when it missed the status event. */
	static final String PREF_STOPPED_BY_USER = "beacon_stopped_by_user";
	private static final String TAG = "LinkyBeacon";
	private static final String ACTION_STOP = "fit.linky.beacon.STOP";
	private static final String ACTION_DISMISSED = "fit.linky.beacon.DISMISSED";
	private static final String RUNNING_CHANNEL_ID = "linky_beacon";
	static final String TRADE_CHANNEL_ID = "linky_beacon_trades";
	private static final int RUNNING_NOTIFICATION_ID = 0x6c6b62;
	private static final long NEARBY_TTL_MS = 120_000L;
	private static final long FRAME_MS = 300L;
	private static final long TICK_MS = 10_000L;
	private static final long SCREEN_OFF_RESCAN_MS = 2_000L;
	private static final long STOP_BOUND_MS = 2_000L;
	private static final String SCAN_FAILED = "scan_failed_";

	record Contact(String pubkey, byte[] key, double priority, String name) {}

	private record Sighting(int state, long lastSeenMs) {}

	private static final Handler main = new Handler(Looper.getMainLooper());
	private static List<Contact> contacts = List.of();
	private static int trade = BeaconCodec.STATE_NEARBY;
	private static int nonce = new SecureRandom().nextInt(256);
	private static byte[] identity;
	private static boolean appResumed;
	/** Receives pubkeys read from peers' IDENTITY characteristic while the identity scan runs. */
	private static Consumer<byte[]> identityListener;
	private static BeaconService instance;
	/** The last start()/stop() call, which a service still being created has to honor. */
	private static boolean wanted;
	static final BeaconStops STOPS = new BeaconStops(main::postDelayed, STOP_BOUND_MS);
	private static volatile boolean running;

	private final Map<String, Sighting> nearby = new LinkedHashMap<>();
	private final Set<String> notified = new HashSet<>();
	private BluetoothAdapter adapter;
	private BluetoothLeAdvertiser advertiser;
	private BluetoothLeScanner scanner;
	private BeaconGatt gatt;
	private BeaconCodec.Listener listener = new BeaconCodec.Listener(Map.of());
	private Map<String, Contact> contactsByPubkey = Map.of();
	private List<BeaconCodec.Frame> frames = List.of();
	private long framesSlot;
	private int frameIndex;
	private TrackedSet contactCallback;
	private AdvertisingSet contactSet;
	private TrackedSet identityCallback;
	private String error;
	private String lastStatus;
	private boolean nearbyDirty;

	private final Runnable cycleFrames = new Runnable() {
		@Override
		public void run() {
			if (contactSet == null || frames.size() < 2) {
				return;
			}
			frameIndex = (frameIndex + 1) % frames.size();
			applyFrame();
			main.postDelayed(this, FRAME_MS);
		}
	};

	private final Runnable tick = new Runnable() {
		@Override
		public void run() {
			long now = System.currentTimeMillis();
			if (BeaconCodec.slot(now) != framesSlot) {
				refreshFrames();
			}
			if (nearby.values().removeIf(sighting -> sighting.lastSeenMs() < now - NEARBY_TTL_MS) || nearbyDirty) {
				dispatchNearby();
			}
			main.postDelayed(this, TICK_MS);
		}
	};

	// Android 14+ lets users swipe away even an ongoing foreground notification.
	private final BroadcastReceiver notificationDismissed = new BroadcastReceiver() {
		@Override
		public void onReceive(Context context, Intent intent) {
			if (wanted) {
				getSystemService(NotificationManager.class).notify(RUNNING_NOTIFICATION_ID, runningNotification());
			}
		}
	};

	private final BroadcastReceiver bluetoothStateReceiver = new BroadcastReceiver() {
		@Override
		public void onReceive(Context context, Intent intent) {
			int state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR);
			if (state == BluetoothAdapter.STATE_ON) {
				startRadio();
			} else if (state == BluetoothAdapter.STATE_TURNING_OFF || state == BluetoothAdapter.STATE_OFF) {
				stopRadio();
			}
			dispatchStatus();
		}
	};

	private final ScanCallback scanCallback = new ScanCallback() {
		@Override
		public void onScanResult(int callbackType, ScanResult result) {
			ScanRecord record = result.getScanRecord();
			if (record == null) {
				return;
			}
			mergePacket(record.getManufacturerSpecificData(BeaconCodec.CONTACT_ADV_ID));
			mergePacket(record.getManufacturerSpecificData(BeaconCodec.CONTACT_SCAN_RESPONSE_ID));
			if (gatt != null) {
				gatt.onScanRecord(result.getDevice(), record);
			}
		}

		@Override
		public void onBatchScanResults(List<ScanResult> results) {
			results.forEach(result -> onScanResult(ScanSettings.CALLBACK_TYPE_ALL_MATCHES, result));
		}

		@Override
		public void onScanFailed(int errorCode) {
			error = SCAN_FAILED + errorCode;
			dispatchStatus();
		}
	};

	/**
	 * Some vendor stacks (Nothing on Android 16) suspend every running scan when the screen turns off, filtered or not,
	 * until it turns on again; a scan started after that keeps running.
	 */
	private final Runnable rescanWhileScreenOff = () -> {
		if (scanner == null || getSystemService(PowerManager.class).isInteractive()) {
			return;
		}
		try {
			scanner.stopScan(scanCallback);
			startScan();
		} catch (IllegalStateException ignored) {
			// The adapter is going down; bluetoothStateReceiver stops the radio.
			return;
		}
		if (error != null && error.startsWith(SCAN_FAILED)) {
			error = null;
			dispatchStatus();
		}
		Log.d(TAG, "scan restarted with the screen off");
	};

	private final BroadcastReceiver screenOffReceiver = new BroadcastReceiver() {
		@Override
		public void onReceive(Context context, Intent intent) {
			// postDelayed counts uptime, which stops while the CPU sleeps.
			getSystemService(PowerManager.class)
				.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "linky:beacon-rescan")
				.acquire(SCREEN_OFF_RESCAN_MS + 1_000L);
			main.removeCallbacks(rescanWhileScreenOff);
			main.postDelayed(rescanWhileScreenOff, SCREEN_OFF_RESCAN_MS);
		}
	};

	static void start(Context context) {
		wanted = true;
		try {
			ContextCompat.startForegroundService(context, new Intent(context, BeaconService.class));
		} catch (ForegroundServiceStartNotAllowedException error) {
			wanted = false;
			dispatchIdle(context, "start_not_allowed");
		}
	}

	static void stop(Context context) {
		stop(context, null);
	}

	/** {@code whenStopped}, if given, runs on the main thread once the stack confirmed every set stopped, or after the bound. */
	static void stop(Context context, Runnable whenStopped) {
		main.post(() -> {
			wanted = false;
			contacts = List.of();
			identity = null;
			if (instance == null) {
				dispatchIdle(context, null);
			} else {
				instance.stopSelf();
			}
			if (whenStopped != null) {
				STOPS.awaitStopped(whenStopped);
			}
		});
	}

	/** Removes the trade notifications, which name contacts and their trades. */
	static void cancelTradeNotifications(Context context) {
		NotificationManager manager = context.getSystemService(NotificationManager.class);
		for (StatusBarNotification shown : manager.getActiveNotifications()) {
			if (TRADE_CHANNEL_ID.equals(shown.getNotification().getChannelId())) {
				manager.cancel(shown.getTag(), shown.getId());
			}
		}
	}

	static boolean isRunning() {
		return running;
	}

	static void dispatchIdle(Context context, String error) {
		BluetoothAdapter adapter = context.getSystemService(BluetoothManager.class).getAdapter();
		JSONObject status = new JSONObject();
		try {
			status.put("running", false)
				.put("bluetoothOn", adapter != null && adapter.isEnabled())
				.put("advertising", false)
				.put("error", error == null ? JSONObject.NULL : error);
		} catch (JSONException ignored) {
			return;
		}
		BeaconEvents.dispatch(EVENT_STATUS, status);
	}

	static void setContacts(List<Contact> next) {
		main.post(() -> {
			List<Contact> sorted = new ArrayList<>(next);
			sorted.sort(Comparator.comparingDouble(Contact::priority));
			contacts = sorted;
			if (instance != null) {
				instance.rebuildListener();
				instance.refreshFrames();
			}
		});
	}

	static void setTrade(int next) {
		main.post(() -> {
			if (trade == next) {
				return;
			}
			trade = next;
			// A fresh nonce keeps one (slot, nonce) mask from ever covering two different states.
			nonce = (nonce + 1) & 0xFF;
			if (instance != null) {
				instance.refreshFrames();
				instance.nearby.forEach((pubkey, sighting) -> instance.notifyMatch(pubkey, sighting.state()));
			}
		});
	}

	static void setIdentity(byte[] pubkey) {
		main.post(() -> {
			identity = pubkey;
			if (instance != null) {
				instance.stopIdentitySet();
				instance.updateIdentitySet();
			}
		});
	}

	static void setAppResumed(boolean resumed) {
		main.post(() -> {
			appResumed = resumed;
			if (instance != null) {
				instance.updateIdentitySet();
			}
		});
	}

	static void setIdentityListener(Consumer<byte[]> listener) {
		main.post(() -> identityListener = listener);
	}

	@Override
	public void onCreate() {
		super.onCreate();
		Log.d(TAG, "service created");
		instance = this;
		running = true;
		adapter = getSystemService(BluetoothManager.class).getAdapter();
		createChannels();
		rebuildListener();
		ContextCompat.registerReceiver(
			this,
			notificationDismissed,
			new IntentFilter(ACTION_DISMISSED),
			ContextCompat.RECEIVER_NOT_EXPORTED
		);
		ContextCompat.registerReceiver(
			this,
			bluetoothStateReceiver,
			new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED),
			ContextCompat.RECEIVER_NOT_EXPORTED
		);
		ContextCompat.registerReceiver(
			this,
			screenOffReceiver,
			new IntentFilter(Intent.ACTION_SCREEN_OFF),
			ContextCompat.RECEIVER_NOT_EXPORTED
		);
		if (adapter != null && adapter.isEnabled()) {
			startRadio();
		}
		main.postDelayed(tick, TICK_MS);
	}

	@Override
	public int onStartCommand(Intent intent, int flags, int startId) {
		if (intent != null && ACTION_STOP.equals(intent.getAction())) {
			getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().putBoolean(PREF_STOPPED_BY_USER, true).apply();
			wanted = false;
			contacts = List.of();
			identity = null;
			stopSelf();
			return START_NOT_STICKY;
		}
		// A started foreground service must call startForeground even when stop() overtook it.
		startForeground(RUNNING_NOTIFICATION_ID, runningNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
		if (!wanted) {
			stopSelf();
			return START_NOT_STICKY;
		}
		lastStatus = null;
		dispatchStatus();
		dispatchNearby();
		return START_NOT_STICKY;
	}

	@Override
	public void onDestroy() {
		Log.d(TAG, "service destroyed");
		main.removeCallbacks(tick);
		main.removeCallbacks(rescanWhileScreenOff);
		unregisterReceiver(notificationDismissed);
		unregisterReceiver(bluetoothStateReceiver);
		unregisterReceiver(screenOffReceiver);
		stopRadio();
		nearby.clear();
		instance = null;
		running = false;
		dispatchIdle(this, null);
		dispatchNearby();
		super.onDestroy();
	}

	@Override
	public IBinder onBind(Intent intent) {
		return null;
	}

	private void startRadio() {
		if (scanner != null) {
			return;
		}
		advertiser = adapter.getBluetoothLeAdvertiser();
		scanner = adapter.getBluetoothLeScanner();
		if (advertiser == null || scanner == null) {
			advertiser = null;
			scanner = null;
			error = "bluetooth_unavailable";
			return;
		}
		error = null;
		startScan();
		gatt = new BeaconGatt(this, main, advertiser);
		refreshFrames();
		updateIdentitySet();
		Log.d(TAG, "radio started");
	}

	private void startScan() {
		List<ScanFilter> filters = List.of(
			new ScanFilter.Builder()
				.setManufacturerData(BeaconCodec.CONTACT_ADV_ID, new byte[] { BeaconCodec.VERSION }, new byte[] { (byte) 0xFF })
				.build(),
			new ScanFilter.Builder().setServiceUuid(BeaconGatt.SERVICE).build(),
			// Any Apple block: the filter only sees the last one, and the overflow area is often an earlier one.
			new ScanFilter.Builder().setManufacturerData(BeaconCodec.APPLE_COMPANY_ID, new byte[0]).build()
		);
		ScanSettings settings = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_POWER).build();
		scanner.startScan(filters, settings, scanCallback);
	}

	private void stopRadio() {
		main.removeCallbacks(cycleFrames);
		// Stopping a set never throws, while stopScan can once the adapter is turning off.
		stopContactSet();
		stopIdentitySet();
		try {
			if (gatt != null) {
				gatt.close();
			}
			if (scanner != null) {
				scanner.stopScan(scanCallback);
			}
		} catch (IllegalStateException ignored) {
			// The adapter is going down and takes the scan with it.
		}
		contactCallback = null;
		contactSet = null;
		identityCallback = null;
		gatt = null;
		advertiser = null;
		scanner = null;
		Log.d(TAG, "radio stopped");
	}

	private void rebuildListener() {
		Map<String, byte[]> keys = new HashMap<>();
		Map<String, Contact> byPubkey = new HashMap<>();
		contacts.forEach(contact -> {
			keys.put(contact.pubkey(), contact.key());
			byPubkey.put(contact.pubkey(), contact);
		});
		listener = new BeaconCodec.Listener(keys);
		contactsByPubkey = byPubkey;
		if (nearby.keySet().retainAll(keys.keySet())) {
			dispatchNearby();
		}
	}

	private void refreshFrames() {
		framesSlot = BeaconCodec.slot(System.currentTimeMillis());
		List<byte[]> entries = new ArrayList<>(contacts.size());
		contacts.forEach(contact -> entries.add(BeaconCodec.entry(contact.key(), framesSlot, nonce, trade)));
		frames = BeaconCodec.frames(nonce, entries);
		frameIndex = 0;
		main.removeCallbacks(cycleFrames);
		if (advertiser == null) {
			return;
		}
		if (frames.isEmpty()) {
			stopContactSet();
		} else if (contactCallback == null) {
			startContactSet();
		} else if (contactSet != null) {
			applyFrame();
			main.postDelayed(cycleFrames, FRAME_MS);
		}
		dispatchStatus();
	}

	private void startContactSet() {
		contactCallback = new TrackedSet() {
			@Override
			void onStarted(AdvertisingSet set) {
				contactSet = set;
				error = null;
				applyFrame();
				main.postDelayed(cycleFrames, FRAME_MS);
				dispatchStatus();
			}

			@Override
			void onFailed(int status) {
				if (this == contactCallback) {
					contactCallback = null;
					error = "advertise_failed_" + status;
					dispatchStatus();
				}
			}
		};
		contactCallback.start(
			advertiser,
			advertisingParameters(AdvertisingSetParameters.INTERVAL_LOW),
			manufacturerData(BeaconCodec.CONTACT_ADV_ID, frames.get(0).adv()),
			manufacturerData(BeaconCodec.CONTACT_SCAN_RESPONSE_ID, frames.get(0).scanResponse())
		);
	}

	private void stopContactSet() {
		if (contactCallback != null && advertiser != null) {
			contactCallback.stop(advertiser);
		}
		contactCallback = null;
		contactSet = null;
	}

	private void applyFrame() {
		BeaconCodec.Frame frame = frames.get(frameIndex);
		contactSet.setAdvertisingData(manufacturerData(BeaconCodec.CONTACT_ADV_ID, frame.adv()));
		contactSet.setScanResponseData(manufacturerData(BeaconCodec.CONTACT_SCAN_RESPONSE_ID, frame.scanResponse()));
	}

	private void updateIdentitySet() {
		boolean wanted = appResumed && identity != null && advertiser != null;
		if (!wanted) {
			stopIdentitySet();
			return;
		}
		if (identityCallback != null) {
			return;
		}
		identityCallback = new TrackedSet() {
			@Override
			void onFailed(int status) {
				if (this == identityCallback) {
					identityCallback = null;
					Log.d(TAG, "identity set failed status=" + status);
				}
			}
		};
		identityCallback.start(
			advertiser,
			advertisingParameters(AdvertisingSetParameters.INTERVAL_MEDIUM),
			manufacturerData(BeaconCodec.IDENTITY_ADV_ID, BeaconCodec.identityAdv(identity)),
			manufacturerData(BeaconCodec.IDENTITY_SCAN_RESPONSE_ID, BeaconCodec.identityScanResponse(identity))
		);
	}

	private void stopIdentitySet() {
		if (identityCallback != null && advertiser != null) {
			identityCallback.stop(advertiser);
		}
		identityCallback = null;
	}

	/** A set's callback; STOPS tracks the set from its start until the stack confirms its stop. */
	abstract static class TrackedSet extends AdvertisingSetCallback {
		void start(BluetoothLeAdvertiser advertiser, AdvertisingSetParameters parameters, AdvertiseData data, AdvertiseData scanResponse) {
			advertiser.startAdvertisingSet(parameters, data, scanResponse, null, null, this);
			STOPS.starting(this);
		}

		void stop(BluetoothLeAdvertiser advertiser) {
			STOPS.stopRequested(this);
			advertiser.stopAdvertisingSet(this);
		}

		@Override
		public final void onAdvertisingSetStarted(AdvertisingSet set, int txPower, int status) {
			if (status != ADVERTISE_SUCCESS) {
				STOPS.stopped(this);
				onFailed(status);
			} else if (!STOPS.isStopped(this)) {
				onStarted(set);
			}
		}

		@Override
		public final void onAdvertisingSetStopped(AdvertisingSet set) {
			STOPS.stopped(this);
		}

		void onStarted(AdvertisingSet set) {}

		abstract void onFailed(int status);
	}

	byte[] contactPacket() {
		List<byte[]> keys = new ArrayList<>(contacts.size());
		contacts.forEach(contact -> keys.add(contact.key()));
		return BeaconCodec.contactPacket(keys, BeaconCodec.slot(System.currentTimeMillis()), nonce, trade);
	}

	byte[] identityValue() {
		return appResumed && identity != null ? identity : new byte[0];
	}

	void mergePacket(byte[] packet) {
		listener.match(packet, BeaconCodec.slot(System.currentTimeMillis())).forEach(this::markSeen);
	}

	void mergeIdentity(byte[] pubkey) {
		if (identityListener != null && pubkey != null && pubkey.length == 32) {
			identityListener.accept(pubkey);
		}
	}

	boolean wantsIdentity() {
		return identityListener != null;
	}

	boolean wantsHandshake() {
		return !contacts.isEmpty() || wantsIdentity();
	}

	private void markSeen(String pubkey, int state) {
		Sighting previous = nearby.put(pubkey, new Sighting(state, System.currentTimeMillis()));
		if (previous != null && previous.state() == state) {
			nearbyDirty = true;
			return;
		}
		dispatchNearby();
		notifyMatch(pubkey, state);
	}

	private void dispatchNearby() {
		nearbyDirty = false;
		JSONArray list = new JSONArray();
		JSONObject detail = new JSONObject();
		try {
			for (Map.Entry<String, Sighting> entry : nearby.entrySet()) {
				list.put(new JSONObject()
					.put("pubkey", entry.getKey())
					.put("state", stateName(entry.getValue().state()))
					.put("lastSeenMs", entry.getValue().lastSeenMs()));
			}
			detail.put("contacts", list);
		} catch (JSONException ignored) {
			return;
		}
		BeaconEvents.dispatch(EVENT_NEARBY, detail);
	}

	private void dispatchStatus() {
		JSONObject status = new JSONObject();
		try {
			status.put("running", true)
				.put("bluetoothOn", adapter != null && adapter.isEnabled())
				.put("advertising", contactSet != null)
				.put("error", error == null ? JSONObject.NULL : error);
		} catch (JSONException ignored) {
			return;
		}
		String serialized = status.toString();
		if (!serialized.equals(lastStatus)) {
			lastStatus = serialized;
			BeaconEvents.dispatch(EVENT_STATUS, status);
		}
	}

	/** Notifies once per contact and session, and only when one side has the cash the other needs. */
	private void notifyMatch(String pubkey, int state) {
		if (trade == BeaconCodec.STATE_NEARBY || state == BeaconCodec.STATE_NEARBY || state == trade) {
			return;
		}
		if (notified.add(pubkey)) {
			notifyTrade(pubkey, state);
		}
	}

	private void notifyTrade(String pubkey, int state) {
		NotificationManager manager = getSystemService(NotificationManager.class);
		if (!manager.areNotificationsEnabled()) {
			return;
		}
		Contact contact = contactsByPubkey.get(pubkey);
		String title = contact == null || contact.name().isEmpty() ? getString(R.string.beacon_trade_fallback_title) : contact.name();
		String text = getString(state == BeaconCodec.STATE_BUY ? R.string.beacon_trade_buy : R.string.beacon_trade_sell);
		Intent open = launchIntent()
			.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
			.putExtra(EXTRA_OPEN_PUBKEY, pubkey);
		Notification notification = new NotificationCompat.Builder(this, TRADE_CHANNEL_ID)
			.setSmallIcon(R.drawable.ic_stat_linky)
			.setContentTitle(title)
			.setContentText(text)
			.setAutoCancel(true)
			.setContentIntent(PendingIntent.getActivity(
				this,
				pubkey.hashCode(),
				open,
				PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
			))
			.build();
		manager.notify(pubkey.hashCode(), notification);
	}

	private Notification runningNotification() {
		PendingIntent openApp = PendingIntent.getActivity(
			this,
			0,
			launchIntent().addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
			PendingIntent.FLAG_IMMUTABLE
		);
		PendingIntent stop = PendingIntent.getService(
			this,
			0,
			new Intent(this, BeaconService.class).setAction(ACTION_STOP),
			PendingIntent.FLAG_IMMUTABLE
		);
		return new NotificationCompat.Builder(this, RUNNING_CHANNEL_ID)
			.setSmallIcon(R.drawable.ic_stat_linky)
			.setContentTitle(getString(R.string.beacon_running_title))
			.setContentText(getString(R.string.beacon_running_text))
			.setOngoing(true)
			.setContentIntent(openApp)
			.setDeleteIntent(PendingIntent.getBroadcast(
				this,
				0,
				new Intent(ACTION_DISMISSED).setPackage(getPackageName()),
				PendingIntent.FLAG_IMMUTABLE
			))
			.addAction(0, getString(R.string.beacon_stop), stop)
			.build();
	}

	private Intent launchIntent() {
		Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
		return launch == null ? new Intent() : launch;
	}

	private void createChannels() {
		NotificationManager manager = getSystemService(NotificationManager.class);
		manager.createNotificationChannel(new NotificationChannel(
			RUNNING_CHANNEL_ID,
			getString(R.string.beacon_running_channel_name),
			NotificationManager.IMPORTANCE_LOW
		));
		manager.createNotificationChannel(new NotificationChannel(
			TRADE_CHANNEL_ID,
			getString(R.string.beacon_trade_channel_name),
			NotificationManager.IMPORTANCE_DEFAULT
		));
	}

	private static AdvertisingSetParameters advertisingParameters(int interval) {
		return new AdvertisingSetParameters.Builder()
			.setLegacyMode(true)
			.setConnectable(false)
			.setScannable(true)
			.setInterval(interval)
			.setTxPowerLevel(AdvertisingSetParameters.TX_POWER_MEDIUM)
			.build();
	}

	private static AdvertiseData manufacturerData(int companyId, byte[] data) {
		AdvertiseData.Builder builder = new AdvertiseData.Builder();
		if (data != null) {
			builder.addManufacturerData(companyId, data);
		}
		return builder.build();
	}

	private static String stateName(int state) {
		return switch (state) {
			case BeaconCodec.STATE_BUY -> "buy";
			case BeaconCodec.STATE_SELL -> "sell";
			default -> "nearby";
		};
	}
}
