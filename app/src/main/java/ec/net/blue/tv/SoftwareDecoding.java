package ec.net.blue.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.DialogInterface;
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

    /**
     * Pregunta, en el mismo aviso de "solo audio", si se activa la decodificacion por software (asi el
     * cliente no tiene que buscar el ajuste en Cuenta). Con "Activar" guarda el ajuste y llama a onEnable
     * para que el reproductor se rehaga con FFmpeg. Devuelve la ventana (para cerrarla en onStop).
     */
    static AlertDialog offer(final Activity a, final Runnable onEnable) {
        AlertDialog d = new AlertDialog.Builder(a, AlertDialog.THEME_DEVICE_DEFAULT_DARK)
                .setTitle("Este canal no muestra imagen")
                .setMessage("Se escucha el audio, pero este equipo no puede mostrar la imagen.\n\n"
                        + "¿Quieres activar la decodificación por software? Suele solucionarlo. "
                        + "Puedes cambiarlo después en " + (Flavor.MOBILE ? "la sección Cuenta." : "Cuenta."))
                .setPositiveButton("Activar", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        set(a, true);
                        onEnable.run();
                    }
                })
                .setNegativeButton("Ahora no", null)
                .create();
        d.show();
        android.widget.Button yes = d.getButton(AlertDialog.BUTTON_POSITIVE);
        if (yes != null) {
            yes.requestFocus(); // en la TV, OK del control activa directamente
        }
        return d;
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
