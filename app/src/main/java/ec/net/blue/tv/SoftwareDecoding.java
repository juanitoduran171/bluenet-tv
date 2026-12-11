package ec.net.blue.tv;

import android.content.Context;
import android.os.Handler;

import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.Renderer;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.exoplayer.video.VideoRendererEventListener;

import java.util.ArrayList;

import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.FfmpegVideoRenderer;

/**
 * Decodificacion de video por software (FFmpeg, biblioteca nextlib). Se enciende desde "Cuenta".
 * Sirve para canales cuyo video el equipo no sabe decodificar, por ejemplo MPEG-2 en celulares
 * (Android solo activa su decodificador MPEG-2 en televisores). El decodificador del equipo sigue
 * teniendo prioridad: FFmpeg solo se usa con los formatos que el equipo no soporta.
 */
final class SoftwareDecoding {
    private static final String PREFS = "bluenet_tv";
    private static final String KEY = "swDecode";

    private SoftwareDecoding() {
    }

    static boolean enabled(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY, false);
    }

    static void set(Context c, boolean on) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY, on).apply();
    }

    /** Texto para el aviso "este canal no muestra imagen" cuando el ajuste esta apagado. */
    static String hint(Context c) {
        if (enabled(c)) {
            return "";
        }
        return Flavor.MOBILE ? "Prueba a activar la decodificación por software en la sección Cuenta."
                : "Prueba a activar la decodificación por software en Cuenta.";
    }

    /** Fabrica de decodificadores del reproductor: la normal y, si el ajuste esta encendido, FFmpeg al final. */
    static DefaultRenderersFactory renderers(Context c) {
        final boolean on = enabled(c);
        DefaultRenderersFactory f = new DefaultRenderersFactory(c) {
            @Override
            protected void buildVideoRenderers(Context ctx, int mode, MediaCodecSelector selector,
                    boolean fallback, Handler handler, VideoRendererEventListener listener,
                    long joiningMs, ArrayList<Renderer> out) {
                super.buildVideoRenderers(ctx, mode, selector, fallback, handler, listener, joiningMs, out);
                if (on) {
                    out.add(new FfmpegVideoRenderer(joiningMs, handler, listener,
                            MAX_DROPPED_VIDEO_FRAME_COUNT_TO_NOTIFY));
                }
            }
        };
        // decodificadores del equipo y, si no tiene uno de audio (AC3, MP2, DTS...), el de FFmpeg
        return f.setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
                .setEnableDecoderFallback(true);
    }
}
