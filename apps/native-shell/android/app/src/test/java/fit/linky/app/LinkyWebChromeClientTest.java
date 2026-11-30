package fit.linky.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class LinkyWebChromeClientTest {

	@Rule
	public TemporaryFolder tempDir = new TemporaryFolder();

	private static String stagedName(String displayName, String mimeType) {
		return LinkyWebChromeClient.stagedFileName(displayName, mimeType, mime -> {
			switch (mime) {
				case "image/jpeg":
					return "jpg";
				case "application/pdf":
					return "pdf";
				default:
					return null;
			}
		});
	}

	@Test
	public void keepsOriginalNameAndAppendsExtensionFromMimeTypeWhenMissing() {
		assertEquals("1000068829.jpg", stagedName("1000068829.jpg", "image/jpeg"));
		assertEquals("scan.pdf", stagedName("scan", "application/pdf"));
		assertEquals("file.jpg", stagedName(null, "image/jpeg"));
		assertEquals("file", stagedName("", null));
	}

	@Test
	public void stripsPathSeparatorsAndLeadingOrTrailingDots() {
		assertEquals("photo.jpg", stagedName("../../evil/photo.jpg", "image/jpeg"));
		assertEquals("secret.pdf", stagedName("..\\secret", "application/pdf"));
		assertEquals("file.jpg", stagedName("..", "image/jpeg"));
		assertEquals("photo.jpg", stagedName(".photo.", "image/jpeg"));
	}

	@Test
	public void stagesStreamToNestedCacheFileAndDeletesCacheTree() throws Exception {
		File root = new File(tempDir.getRoot(), "picked-files");
		File target = new File(new File(root, "1/0"), "photo.jpg");
		byte[] bytes = "jpeg-bytes".getBytes(StandardCharsets.UTF_8);

		LinkyWebChromeClient.copyToFile(new ByteArrayInputStream(bytes), target);
		assertTrue(target.exists());
		assertArrayEquals(bytes, Files.readAllBytes(target.toPath()));

		LinkyWebChromeClient.deleteRecursively(root);
		assertFalse(root.exists());
	}
}
