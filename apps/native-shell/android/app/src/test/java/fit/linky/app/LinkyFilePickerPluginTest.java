package fit.linky.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.junit.Test;

public class LinkyFilePickerPluginTest {

	private static List<String> mimeTypes(String... accept) {
		return LinkyFilePickerPlugin.mimeTypes(Arrays.asList(accept), extension -> {
			switch (extension) {
				case "pdf":
					return "application/pdf";
				case "json":
					return "application/json";
				case "txt":
					return "text/plain";
				default:
					return null;
			}
		});
	}

	@Test
	public void readsTheTypesOfAnAcceptList() {
		assertEquals(Collections.singletonList("image/*"), mimeTypes("image/*"));
		assertEquals(Arrays.asList("image/*", "application/pdf"), mimeTypes("image/*,application/pdf,.pdf"));
		assertEquals(Arrays.asList("text/plain", "application/json"), mimeTypes(".txt,.json,application/json,text/plain"));
	}

	@Test
	public void allowsAnyFileForAnEmptyListOrAnUnknownExtension() {
		assertTrue(mimeTypes().isEmpty());
		assertTrue(mimeTypes("").isEmpty());
		assertTrue(mimeTypes(".linky,application/json").isEmpty());
		assertTrue(mimeTypes("*/*").isEmpty());
	}

	@Test
	public void opensThePhotoPickerOnlyForImages() {
		assertTrue(LinkyFilePickerPlugin.acceptsOnlyImages(mimeTypes("image/*")));
		assertTrue(LinkyFilePickerPlugin.acceptsOnlyImages(mimeTypes("image/png, image/jpeg")));
		assertFalse(LinkyFilePickerPlugin.acceptsOnlyImages(mimeTypes("image/*,application/pdf,.pdf")));
		assertFalse(LinkyFilePickerPlugin.acceptsOnlyImages(mimeTypes()));
	}
}
