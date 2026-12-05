package fit.linky.beacon;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.ChecksSdkIntAtLeast;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** The module's calls: beacon permissions, key table, service lifecycle and the identity scan. */
@SuppressLint("MissingPermission")
final class BeaconBridge {
	/** Asks the user for {@code permissions} and runs {@code done} once they answered. */
	interface PermissionRequester {
		void request(String[] permissions, Runnable done);
	}

	private static final String TAG = "LinkyBeacon";
	private static final String EVENT_PERMISSION = "linky-beacon-permission";
	private static final String EVENT_IDENTITIES = "linky-beacon-identities";
	private static final String EVENT_OPEN_CONVERSATION = "linky-beacon-open-conversation";
	private static final String PREF_PERMISSION_REQUESTED = "beacon_permission_requested";
	private static final long IDENTITY_TTL_MS = 120_000L;
	private static final long IDENTITY_TICK_MS = 10_000L;

	private final Context context;
	private final Supplier<Activity> activity;
	private final SharedPreferences preferences;
	private final PermissionRequester permissionRequester;
	private final Handler main = new Handler(Looper.getMainLooper());
	private final Map<String, Long> identities = new LinkedHashMap<>();
	private boolean identityScanWanted;
	private boolean activityResumed;
	private BluetoothLeScanner identityScanner;
	private boolean appListening;
	private String pendingOpenPubkey;

	private final ScanCallback identityCallback = new ScanCallback() {
		@Override
		public void onScanResult(int callbackType, ScanResult result) {
			ScanRecord record = result.getScanRecord();
			byte[] pubkey = record == null ? null : BeaconCodec.identityPubkey(
				record.getManufacturerSpecificData(BeaconCodec.IDENTITY_ADV_ID),
				record.getManufacturerSpecificData(BeaconCodec.IDENTITY_SCAN_RESPONSE_ID)
			);
			if (pubkey != null) {
				addIdentity(pubkey);
			}
		}

		@Override
		public void onScanFailed(int errorCode) {
			Log.d(TAG, "identity scan failed code=" + errorCode);
			main.removeCallbacks(identityExpiry);
			identityScanner = null;
		}
	};

	private final Runnable identityExpiry = new Runnable() {
		@Override
		public void run() {
			long cutoff = System.currentTimeMillis() - IDENTITY_TTL_MS;
			if (identities.values().removeIf(lastSeenMs -> lastSeenMs < cutoff)) {
				dispatchIdentities();
			}
			main.postDelayed(this, IDENTITY_TICK_MS);
		}
	};

	BeaconBridge(Context context, Supplier<Activity> activity, PermissionRequester permissionRequester) {
		this.context = context;
		this.activity = activity;
		this.preferences = context.getSharedPreferences(BeaconService.PREFS_NAME, Context.MODE_PRIVATE);
		this.permissionRequester = permissionRequester;
	}

	public String getPermissionState() {
		if (!isSupported()) {
			return "unsupported";
		}
		String[] permissions = bluetoothPermissions();
		if (Arrays.stream(permissions).allMatch(this::isGranted)) {
			return "granted";
		}
		Activity current = activity.get();
		boolean canAsk = !preferences.getBoolean(PREF_PERMISSION_REQUESTED, false) || current != null && Arrays.stream(permissions)
			.anyMatch(permission -> !isGranted(permission) && current.shouldShowRequestPermissionRationale(permission));
		return canAsk ? "prompt" : "denied";
	}

	public void requestPermissions() {
		if (!isSupported()) {
			dispatchPermission();
			return;
		}
		preferences.edit().putBoolean(PREF_PERMISSION_REQUESTED, true).apply();
		List<String> permissions = new ArrayList<>(Arrays.asList(bluetoothPermissions()));
		if (Build.VERSION.SDK_INT >= 33) {
			permissions.add(Manifest.permission.POST_NOTIFICATIONS);
		}
		main.post(() -> permissionRequester.request(permissions.toArray(new String[0]), this::dispatchPermission));
	}

	public void setKeys(String json) {
		if (!isSupported()) {
			return;
		}
		List<BeaconService.Contact> contacts = new ArrayList<>();
		try {
			JSONArray table = new JSONArray(json);
			for (int i = 0; i < table.length(); i++) {
				JSONObject row = table.getJSONObject(i);
				String pubkey = row.optString("pubkey").toLowerCase(Locale.ROOT);
				byte[] key = BeaconCodec.unhex(row.optString("beaconKeyHex"), 32);
				if (BeaconCodec.unhex(pubkey, 32) != null && key != null) {
					contacts.add(new BeaconService.Contact(pubkey, key, row.optDouble("priority", 0), row.optString("name")));
				}
			}
		} catch (JSONException error) {
			Log.d(TAG, "setKeys ignored malformed table");
			return;
		}
		BeaconService.setContacts(contacts);
	}

	public void setTrade(String trade) {
		if (!isSupported()) {
			return;
		}
		BeaconService.setTrade(switch (String.valueOf(trade)) {
			case "buy" -> BeaconCodec.STATE_BUY;
			case "sell" -> BeaconCodec.STATE_SELL;
			default -> BeaconCodec.STATE_NEARBY;
		});
	}

	/** The user's own x-only pubkey, broadcast in the identity set. */
	public void setIdentity(String pubkeyHex) {
		if (isSupported()) {
			BeaconService.setIdentity(BeaconCodec.unhex(pubkeyHex, 32));
		}
	}

	public void start() {
		main.post(() -> {
			appListening = true;
			if (pendingOpenPubkey != null) {
				dispatchOpenConversation(pendingOpenPubkey);
				pendingOpenPubkey = null;
			}
		});
		if (!isSupported()) {
			return;
		}
		if (!"granted".equals(getPermissionState())) {
			BeaconService.dispatchIdle(context, "permission");
		} else {
			main.post(() -> BeaconService.start(context));
		}
	}

	public void stop() {
		if (isSupported()) {
			BeaconService.stop(context);
		}
	}

	/** Whether the notification's Stop action ran since the last call; reading clears it. */
	public boolean takeStoppedByUser() {
		boolean stopped = preferences.getBoolean(BeaconService.PREF_STOPPED_BY_USER, false);
		if (stopped) {
			preferences.edit().remove(BeaconService.PREF_STOPPED_BY_USER).apply();
		}
		return stopped;
	}

	public boolean isRunning() {
		return isSupported() && BeaconService.isRunning();
	}

	public void startIdentityScan() {
		if (isSupported()) {
			main.post(() -> {
				identityScanWanted = true;
				updateIdentityScan();
			});
		}
	}

	public void stopIdentityScan() {
		if (isSupported()) {
			main.post(() -> {
				identityScanWanted = false;
				updateIdentityScan();
				identities.clear();
				dispatchIdentities();
			});
		}
	}

	void onResume() {
		activityResumed = true;
		if (isSupported()) {
			BeaconService.setAppResumed(true);
			updateIdentityScan();
		}
	}

	void onPause() {
		activityResumed = false;
		if (isSupported()) {
			BeaconService.setAppResumed(false);
			updateIdentityScan();
		}
	}

	/** Handles a trade notification tap; the event waits for {@link #start()} when the app is still loading. */
	void handleIntent(Intent intent) {
		String pubkey = intent == null ? null : intent.getStringExtra(BeaconService.EXTRA_OPEN_PUBKEY);
		if (pubkey == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
			return;
		}
		intent.removeExtra(BeaconService.EXTRA_OPEN_PUBKEY);
		if (appListening) {
			dispatchOpenConversation(pubkey);
		} else {
			pendingOpenPubkey = pubkey;
		}
	}

	private void updateIdentityScan() {
		boolean wanted = identityScanWanted && activityResumed && "granted".equals(getPermissionState());
		BeaconService.setIdentityListener(wanted ? this::addIdentity : null);
		if (wanted == (identityScanner != null)) {
			return;
		}
		if (!wanted) {
			main.removeCallbacks(identityExpiry);
			try {
				identityScanner.stopScan(identityCallback);
			} catch (IllegalStateException ignored) {
				// Bluetooth is already off, which ended the scan.
			}
			identityScanner = null;
			return;
		}
		BluetoothAdapter adapter = context.getSystemService(BluetoothManager.class).getAdapter();
		identityScanner = adapter == null || !adapter.isEnabled() ? null : adapter.getBluetoothLeScanner();
		if (identityScanner == null) {
			return;
		}
		ScanFilter filter = new ScanFilter.Builder()
			.setManufacturerData(BeaconCodec.IDENTITY_ADV_ID, new byte[] { BeaconCodec.VERSION }, new byte[] { (byte) 0xFF })
			.build();
		ScanSettings settings = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
		identityScanner.startScan(List.of(filter), settings, identityCallback);
		main.postDelayed(identityExpiry, IDENTITY_TICK_MS);
	}

	private void addIdentity(byte[] pubkey) {
		if (identities.put(BeaconCodec.hex(pubkey), System.currentTimeMillis()) == null) {
			dispatchIdentities();
		}
	}

	private void dispatchIdentities() {
		JSONObject detail = new JSONObject();
		try {
			detail.put("pubkeys", new JSONArray(identities.keySet()));
		} catch (JSONException ignored) {
			return;
		}
		BeaconEvents.dispatch(EVENT_IDENTITIES, detail);
	}

	private void dispatchOpenConversation(String pubkey) {
		JSONObject detail = new JSONObject();
		try {
			detail.put("pubkey", pubkey);
		} catch (JSONException ignored) {
			return;
		}
		BeaconEvents.dispatch(EVENT_OPEN_CONVERSATION, detail);
	}

	private void dispatchPermission() {
		JSONObject detail = new JSONObject();
		try {
			detail.put("state", getPermissionState());
		} catch (JSONException ignored) {
			return;
		}
		BeaconEvents.dispatch(EVENT_PERMISSION, detail);
	}

	/** Forgets what the bridge and the service stored and the trade notifications they showed, at sign-out. */
	void clearStoredState() {
		preferences.edit().clear().apply();
		BeaconService.cancelTradeNotifications(context);
	}

	/** Stops the identity scan and the service; {@code done} gets whether the beacon went off the air in time. */
	void stopConfirmed(Consumer<Boolean> done) {
		main.post(() -> {
			identityScanWanted = false;
			updateIdentityScan();
			identities.clear();
			dispatchIdentities();
			if (isSupported()) {
				BeaconService.stop(context, done);
			} else {
				done.accept(true);
			}
		});
	}

	@ChecksSdkIntAtLeast(api = 31)
	private boolean isSupported() {
		return Build.VERSION.SDK_INT >= 31
			&& context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)
			&& context.getSystemService(BluetoothManager.class).getAdapter() != null;
	}

	private boolean isGranted(String permission) {
		return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
	}

	private static String[] bluetoothPermissions() {
		return new String[] {
			Manifest.permission.BLUETOOTH_SCAN,
			Manifest.permission.BLUETOOTH_ADVERTISE,
			Manifest.permission.BLUETOOTH_CONNECT,
		};
	}
}
