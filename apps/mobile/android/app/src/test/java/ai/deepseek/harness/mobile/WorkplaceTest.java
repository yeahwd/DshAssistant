package ai.deepseek.harness.mobile;

import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;

/** Inputs crossing from Android intents or external file providers into the worker API. */
public final class WorkplaceTest {
    private static final String ID = "eec0c71a-df6b-49a7-9b82-b1e2e4505f67";

    @Test public void normalizesTrustedHttpsOrigin() {
        assertEquals("https://example.org:8443", new Workplace("https://example.org:8443/").origin());
    }
    @Test public void refusesNonOriginDestinations() {
        for (String s : new String[]{"http://a.test", "https://user@a.test","https://a.test/orders","https://a.test?u=1",
                "https://a.test/#token","https://a.test:0", "https://a.test:99999", "not-a-url"})
            assertThrows(IllegalArgumentException.class, () -> new Workplace(s));
    }
    @Test public void extractsOnlyATaskFromALocalLink() {
        assertEquals(ID, Workplace.taskLink("dsh-workplace://task/" + ID));
        for (String s : new String[]{"https://task/"+ID, "dsh-workplace://other/@"+ID, "dsh-workplace://task/"+ID+"?server=https://other",
                "dsh-workplace://task/"+ID+"#result","dsh-workplace://task/../"+ID,"dsh-workplace://task/%65"+ID.substring(1),
                "dsh-workplace://user@task/"+ID, "dsh-workplace://task/anything", null}) assertNull(Workplace.taskLink(s));
    }
    @Test public void preservesUtf8AttachmentBytes() throws Exception {
        byte[] data = "共享\n".getBytes(StandardCharsets.UTF_8);
        Workplace.validateDocument("任务", "共享.MD", data);
        assertArrayEquals(data, Workplace.read(new ByteArrayInputStream(data), data.length));
    }
    @Test public void rejectsUnusableDocumentsBeforeSubmission() {
        byte[] ok = new byte[0];
        for (String s : new String[]{"../x.txt","sub\\a.md","a.pdf","bad\nname.txt"})
            assertThrows(IllegalArgumentException.class, () -> Workplace.validateDocument("title", s, ok));
        assertThrows(IllegalArgumentException.class, () -> Workplace.validateDocument(" ", "a.txt", ok));
        assertThrows(CharacterCodingException.class, () -> Workplace.validateDocument("x", "a.txt", new byte[]{(byte)0xff}));
        assertThrows(IllegalArgumentException.class, () -> Workplace.validateDocument("x", "a.txt", new byte[]{0}));
        assertThrows(IOException.class, () -> Workplace.read(new ByteArrayInputStream(new byte[100]), 99));
    }
    @Test public void requiresACompleteSessionBeforeSaving() throws Exception {
        var values = new JSONObject().put("user","a").put("org","o").put("token","wrong");
        assertThrows(IOException.class, () -> Workplace.validateLogin(values));
        values.put("token","0".repeat(64));
        assertSame(values, Workplace.validateLogin(values));
    }
}
