package fit.linky.app;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Log;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;

/**
 * Stages picked content:// URIs into app cache before handing them to WebView.
 *
 * Some Android WebView builds fail to read content:// URIs from <input type="file">
 * with NotReadableError (e.g. photo-picker URIs whose mtime shifts across opens),
 * while a local file in cacheDir has a stable POSIX mtime and reads reliably.
 */
final class LinkyWebChromeClient extends BridgeWebChromeClient {

	private static final String LOG_TAG = "LinkyFileChooser";
	private static final String CACHE_DIR_NAME = "picked-files";
	private static final String DEFAULT_FILE_NAME = "file";
	private static final int COPY_BUFFER_BYTES = 8192;

	private final Bridge bridge;
	private final Context appContext;
	private final File cacheRoot;
	private final AtomicInteger nextBatchId = new AtomicInteger();

	LinkyWebChromeClient(Bridge bridge) {
		super(bridge);
		this.bridge = bridge;
		this.appContext = bridge.getContext().getApplicationContext();
		this.cacheRoot = new File(appContext.getCacheDir(), CACHE_DIR_NAME);
		// FIFO order on bridge.execute guarantees startup cleanup finishes before any pick.
		bridge.execute(() -> deleteRecursively(cacheRoot));
	}

	@Override
	public boolean onShowFileChooser(
		WebView webView,
		ValueCallback<Uri[]> filePathCallback,
		FileChooserParams fileChooserParams
	) {
		ValueCallback<Uri[]> stagingCallback = uris -> {
			if (uris == null || uris.length == 0) {
				filePathCallback.onReceiveValue(uris);
				return;
			}
			int batchId = nextBatchId.incrementAndGet();
			bridge.execute(() -> {
				Uri[] staged = stageContentUris(uris, batchId);
				bridge.executeOnMainThread(() -> filePathCallback.onReceiveValue(staged));
			});
		};
		return super.onShowFileChooser(webView, stagingCallback, fileChooserParams);
	}

	private Uri[] stageContentUris(Uri[] uris, int batchId) {
		ContentResolver resolver = appContext.getContentResolver();
		Uri[] result = new Uri[uris.length];
		for (int i = 0; i < uris.length; i++) {
			Uri uri = uris[i];
			if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
				result[i] = uri;
				continue;
			}
			result[i] = stageContentUri(resolver, uri, batchId, i);
		}
		return result;
	}

	private Uri stageContentUri(ContentResolver resolver, Uri uri, int batchId, int index) {
		String fileName = stagedFileName(
			queryDisplayName(resolver, uri),
			safeGetType(resolver, uri),
			mime -> MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
		);
		File target = new File(new File(cacheRoot, batchId + "/" + index), fileName);
		try (InputStream input = resolver.openInputStream(uri)) {
			if (input == null) {
				Log.w(LOG_TAG, "openInputStream returned null for picked URI");
				return uri;
			}
			copyToFile(input, target);
			return Uri.fromFile(target);
		} catch (IOException | RuntimeException error) {
			deleteRecursively(target);
			Log.w(LOG_TAG, "Failed to stage picked content URI, falling back to original", error);
			return uri;
		}
	}

	private static String queryDisplayName(ContentResolver resolver, Uri uri) {
		try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
			if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) {
				return cursor.getString(0);
			}
		} catch (RuntimeException ignored) {
			// Providers without DISPLAY_NAME still serve bytes.
		}
		return null;
	}

	private static String safeGetType(ContentResolver resolver, Uri uri) {
		try {
			return resolver.getType(uri);
		} catch (RuntimeException ignored) {
			return null;
		}
	}

	static String stagedFileName(
		String displayName,
		String mimeType,
		Function<String, String> extensionOfMimeType
	) {
		String clean = sanitizeBaseName(displayName);
		if (clean.isEmpty()) {
			clean = DEFAULT_FILE_NAME;
		}
		int dot = clean.lastIndexOf('.');
		boolean hasExtension = dot > 0 && dot < clean.length() - 1;
		if (!hasExtension && mimeType != null && !mimeType.isEmpty()) {
			String extension = extensionOfMimeType.apply(mimeType);
			if (extension != null && !extension.isEmpty()) {
				clean = clean + "." + extension;
			}
		}
		return clean;
	}

	private static String sanitizeBaseName(String raw) {
		if (raw == null) {
			return "";
		}
		int lastSeparator = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
		String base = (lastSeparator >= 0 ? raw.substring(lastSeparator + 1) : raw).trim();
		StringBuilder safe = new StringBuilder(base.length());
		for (int i = 0; i < base.length(); i++) {
			char ch = base.charAt(i);
			if (ch >= 32 && ch != 127) {
				safe.append(ch);
			}
		}
		String result = safe.toString().trim();
		while (result.startsWith(".")) {
			result = result.substring(1).trim();
		}
		while (result.endsWith(".")) {
			result = result.substring(0, result.length() - 1).trim();
		}
		return result;
	}

	static void copyToFile(InputStream input, File target) throws IOException {
		File parent = target.getParentFile();
		if (parent != null && !parent.exists() && !parent.mkdirs()) {
			throw new IOException("Could not create cache directory");
		}
		byte[] buffer = new byte[COPY_BUFFER_BYTES];
		try (OutputStream output = new FileOutputStream(target)) {
			int read;
			while ((read = input.read(buffer)) != -1) {
				output.write(buffer, 0, read);
			}
		}
	}

	static void deleteRecursively(File file) {
		if (file == null || !file.exists()) {
			return;
		}
		File[] children = file.listFiles();
		if (children != null) {
			for (File child : children) {
				deleteRecursively(child);
			}
		}
		file.delete();
	}
}
