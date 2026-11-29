package fit.linky.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Function;

/**
 * Picks files and returns their content URIs, which the page reads through
 * Capacitor's local server (Capacitor.convertFileSrc) instead of a file input.
 *
 * The WebView refuses to read some files picked through a file input with
 * NotReadableError, e.g. photos from the photo picker on Android 13.
 */
@CapacitorPlugin(name = "LinkyFilePicker")
public class LinkyFilePickerPlugin extends Plugin {

	private static final String ANY_TYPE = "*/*";

	@PluginMethod
	public void pick(PluginCall call) {
		List<String> accept = new ArrayList<>();
		try {
			accept = call.getArray("accept", new JSArray()).toList();
		} catch (JSONException ignored) {
			// An unreadable accept list picks any file, as an input without accept does.
		}
		boolean multiple = Boolean.TRUE.equals(call.getBoolean("multiple", false));
		startActivityForResult(call, pickIntent(mimeTypes(accept), multiple), "onPicked");
	}

	private Intent pickIntent(List<String> mimeTypes, boolean multiple) {
		if (acceptsOnlyImages(mimeTypes)) {
			PickVisualMediaRequest request = new PickVisualMediaRequest.Builder()
				.setMediaType(ActivityResultContracts.PickVisualMedia.ImageOnly.INSTANCE)
				.build();
			return multiple
				? new ActivityResultContracts.PickMultipleVisualMedia().createIntent(getContext(), request)
				: new ActivityResultContracts.PickVisualMedia().createIntent(getContext(), request);
		}
		Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
		intent.addCategory(Intent.CATEGORY_OPENABLE);
		intent.setType(mimeTypes.size() == 1 ? mimeTypes.get(0) : ANY_TYPE);
		if (mimeTypes.size() > 1) {
			intent.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toArray(new String[0]));
		}
		intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
		return intent;
	}

	@ActivityCallback
	private void onPicked(PluginCall call, ActivityResult result) {
		if (call == null) {
			return;
		}
		JSArray files = new JSArray();
		Intent data = result.getData();
		if (result.getResultCode() == Activity.RESULT_OK && data != null) {
			for (Uri uri : pickedUris(data)) {
				files.put(describe(uri));
			}
		}
		JSObject response = new JSObject();
		response.put("files", files);
		call.resolve(response);
	}

	private static List<Uri> pickedUris(Intent data) {
		List<Uri> uris = new ArrayList<>();
		if (data.getClipData() != null) {
			for (int i = 0; i < data.getClipData().getItemCount(); i++) {
				uris.add(data.getClipData().getItemAt(i).getUri());
			}
		} else if (data.getData() != null) {
			uris.add(data.getData());
		}
		return uris;
	}

	private JSObject describe(Uri uri) {
		ContentResolver resolver = getContext().getContentResolver();
		JSObject file = new JSObject();
		file.put("uri", uri.toString());
		String type = resolver.getType(uri);
		if (type != null) {
			file.put("type", type);
		}
		try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
			if (cursor != null && cursor.moveToFirst()) {
				if (!cursor.isNull(0)) {
					file.put("name", cursor.getString(0));
				}
				if (!cursor.isNull(1)) {
					file.put("size", cursor.getLong(1));
				}
			}
		} catch (RuntimeException ignored) {
			// A provider without these columns still serves the bytes.
		}
		return file;
	}

	/** The MIME types an HTML accept list names, or none when it allows any file; extensions map through MimeTypeMap. */
	static List<String> mimeTypes(List<String> accept) {
		return mimeTypes(accept, extension -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension));
	}

	static List<String> mimeTypes(List<String> accept, Function<String, String> typeOfExtension) {
		Set<String> types = new LinkedHashSet<>();
		for (String entry : accept) {
			for (String part : entry.split(",")) {
				String token = part.trim().toLowerCase();
				if (token.isEmpty()) {
					continue;
				}
				String type = token.startsWith(".") ? typeOfExtension.apply(token.substring(1)) : token;
				if (type == null || type.equals(ANY_TYPE)) {
					return new ArrayList<>();
				}
				types.add(type);
			}
		}
		return new ArrayList<>(types);
	}

	static boolean acceptsOnlyImages(List<String> mimeTypes) {
		if (mimeTypes.isEmpty()) {
			return false;
		}
		for (String type : mimeTypes) {
			if (!type.startsWith("image/")) {
				return false;
			}
		}
		return true;
	}
}
