package fit.linky.beacon;

import static org.junit.Assert.assertEquals;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.junit.Test;

/** Logcat is readable beyond the app, so the module's log lines carry no peer address, packet bytes or key. */
public class LogLinesTest {
	private static final Pattern LOG_CALL = Pattern.compile("Log\\.[a-z]\\(");
	private static final Pattern PEER_DATA = Pattern.compile("getAddress|address|hex\\(|pubkey|beaconKey|packet");

	@Test
	public void noLogLineNamesAPeerOrItsData() throws IOException {
		List<String> offenders = new ArrayList<>();
		try (Stream<Path> sources = Files.walk(Paths.get("src/main/java"))) {
			for (Path source : sources.filter(path -> path.toString().endsWith(".java")).toList()) {
				List<String> lines = Files.readAllLines(source);
				for (int i = 0; i < lines.size(); i++) {
					String line = lines.get(i);
					if (LOG_CALL.matcher(line).find() && PEER_DATA.matcher(line).find()) {
						offenders.add(source.getFileName() + ":" + (i + 1) + " " + line.trim());
					}
				}
			}
		}
		assertEquals(List.of(), offenders);
	}
}
