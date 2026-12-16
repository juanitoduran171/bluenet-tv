package ec.net.blue.tv;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.AbsListView;
import android.widget.AdapterView;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.ListView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;

import ec.net.blue.tv.XtreamClient.Stream;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** Reproductor interno basado en ExoPlayer (Media3) + decodificador FFmpeg para audio. */
public class PlayerActivity extends Activity {

    /** Lista de reproduccion actual (la categoria que se estaba viendo) y posicion. */
    static List<Stream> queue;
    static int index;
    /** Categoria desde la que se abrio la lista ("*" = Todos), para retomar el ultimo canal. */
    static String queueCategory = "*";

    private static final int LIVE_TIMEOUT_MS = 15000;   // espera maxima a que un canal empiece
    private static final int VOD_TIMEOUT_MS = 30000;
    private static final int FIRST_FRAME_MS = 8000;     // listo pero sin imagen tras este tiempo = sin video
    private static final int MAX_FAILS_LIVE = 3;
    private static final int MAX_FAILS_VOD = 2;

    private ExoPlayer player;
    private FrameLayout root;
    private SurfaceView surface;
    private View overlay;
    private TextView title;
    private TextView info;
    private LinearLayout epgNowRow;
    private TextView epgNow;       // "Ahora: programa"
    private TextView epgHours;     // "20:00 – 21:00" (aparte, para que no se corte)
    private TextView epgDesc;      // descripcion del programa actual
    private TextView epgNext;      // "Después: 21:00  programa"
    private ProgressBar bar;
    private ProgressBar spinner;
    private TextView status;       // "Cargando..." bajo el indicador
    private TextView errorView;    // mensaje central (fallo total)
    private TextView banner;       // aviso no bloqueante (canal sin imagen)
    private LinearLayout chanPanel; // lista de canales (OK en un canal en vivo)
    private ListView chanListView;
    private ChanAdapter chanAdapter;

    private boolean live;
    private int attempt;           // fallos acumulados del elemento actual (decide el formato)
    private int noVideoTried;      // veces que probamos otro formato por falta de imagen
    private long resumeMs;         // para reanudar una pelicula tras un error
    private boolean failed;        // fallo total mostrado
    private boolean gotFirstFrame;
    private long lastSeekAt;
    private String currentUrl = "";
    private String lastError = "";
    private float videoAspect;     // 0 = desconocido
    private int generation;        // invalida callbacks de un play() anterior

    private final Handler h = new Handler(Looper.getMainLooper());

    // Televisor apagado sin que el equipo se suspenda: tras horas sin tocar el control en vivo se pregunta
    private static final long IDLE_ASK_MS = 4L * 60 * 60 * 1000;
    private static final long IDLE_EXIT_MS = 60 * 1000;
    private long lastKey = System.currentTimeMillis();
    private android.app.AlertDialog stillDialog;
    private android.app.AlertDialog swDialog;
    private boolean swOffered; // la pregunta de decodificacion por software sale una vez por reproductor
    private final Runnable idleCheck = new Runnable() {
        @Override
        public void run() {
            if (live && stillDialog == null && System.currentTimeMillis() - lastKey > IDLE_ASK_MS) {
                askStillWatching();
            }
            h.postDelayed(this, 30000);
        }
    };
    private final Runnable idleExit = new Runnable() {
        @Override
        public void run() {
            finish(); // nadie respondio: vuelve al menu y corta la transmision
        }
    };

    private void askStillWatching() {
        stillDialog = new android.app.AlertDialog.Builder(this, android.app.AlertDialog.THEME_DEVICE_DEFAULT_DARK)
                .setTitle("¿Sigues viendo?")
                .setMessage("Si no presionas ningún botón, volveremos al menú en 1 minuto.")
                .setPositiveButton("Seguir viendo", null)
                .setOnDismissListener(new android.content.DialogInterface.OnDismissListener() {
                    @Override
                    public void onDismiss(android.content.DialogInterface d) {
                        h.removeCallbacks(idleExit);
                        stillDialog = null;
                        lastKey = System.currentTimeMillis();
                    }
                })
                .create();
        stillDialog.show();
        h.postDelayed(idleExit, IDLE_EXIT_MS);
    }
    private final Runnable hideOverlay = new Runnable() {
        @Override
        public void run() {
            overlay.setVisibility(View.GONE);
        }
    };
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            updateInfo();
            h.postDelayed(this, 500);
        }
    };
    private final Runnable replay = new Runnable() {
        @Override
        public void run() {
            play();
        }
    };
    private final Runnable loadTimeout = new Runnable() {
        @Override
        public void run() {
            onPlaybackError("tiempo de espera agotado");
        }
    };
    private final Runnable hidePanel = new Runnable() {
        @Override
        public void run() {
            hideChannelList();
        }
    };
    private final Runnable firstFrameCheck = new Runnable() {
        @Override
        public void run() {
            if (!gotFirstFrame && !failed) {
                handleNoVideo("listo pero sin imagen");
            }
        }
    };

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onPlaybackStateChanged(int state) {
            if (state == Player.STATE_BUFFERING) {
                spinner.setVisibility(View.VISIBLE);
            } else if (state == Player.STATE_READY) {
                h.removeCallbacks(loadTimeout);
                spinner.setVisibility(View.GONE);
                status.setVisibility(View.GONE);
                errorView.setVisibility(View.GONE);
                failed = false;
                if (!live) {
                    if (resumeMs > 0) {
                        player.seekTo(resumeMs);
                        resumeMs = 0;
                    }
                    attempt = 0;
                } else {
                    checkTracks(player.getCurrentTracks());
                    if (!gotFirstFrame) {
                        h.removeCallbacks(firstFrameCheck);
                        h.postDelayed(firstFrameCheck, FIRST_FRAME_MS);
                    }
                }
            } else if (state == Player.STATE_ENDED) {
                if (live) {
                    h.postDelayed(replay, 1000); // un canal en vivo no deberia terminar: reconecta
                } else if (queue.get(index).type == XtreamClient.TYPE_EPISODE && index + 1 < queue.size()) {
                    // serie: sigue con el proximo episodio
                    index++;
                    attempt = 0;
                    noVideoTried = 0;
                    resumeMs = 0;
                    play();
                } else {
                    finish();
                }
            }
        }

        @Override
        public void onPlayerError(PlaybackException e) {
            Log.w(Config.TAG, "player: " + e.getErrorCodeName() + " url=" + currentUrl, e);
            if (live && e.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
                // nos quedamos atras de la ventana en vivo: volvemos al punto en vivo
                player.seekToDefaultPosition();
                player.prepare();
                return;
            }
            onPlaybackError(e.getErrorCodeName());
        }

        @Override
        public void onTracksChanged(Tracks tracks) {
            if (live && player.getPlaybackState() == Player.STATE_READY) {
                checkTracks(tracks);
            }
        }

        @Override
        public void onRenderedFirstFrame() {
            gotFirstFrame = true;
            h.removeCallbacks(firstFrameCheck);
            banner.setVisibility(View.GONE);
            if (live) {
                // formato confirmado para este canal
                Session.extOk.put(queue.get(index).id, Playback.extOfUrl(currentUrl));
                Session.saveLastChannel(PlayerActivity.this, queue.get(index).id, queueCategory);
                attempt = 0;
                noVideoTried = 0;
            }
        }

        @Override
        public void onVideoSizeChanged(VideoSize vs) {
            if (vs.width > 0 && vs.height > 0) {
                videoAspect = vs.width * vs.pixelWidthHeightRatio / vs.height;
                fitSurface();
            }
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Session.load(this);
        if (queue == null || queue.isEmpty() || index < 0 || index >= queue.size() || !Session.isLoggedIn()) {
            finish();
            return;
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        buildUi();
        buildPlayer();
        play();
        h.postDelayed(idleCheck, 30000);
        Epg.addListener(epgListener);
    }

    /** Llego la guia de un canal: repinta la barra (si esta a la vista) y la lista de canales. */
    private final Epg.Listener epgListener = new Epg.Listener() {
        @Override
        public void onEpg() {
            if (overlay != null && overlay.getVisibility() == View.VISIBLE && player != null) {
                updateInfo();
            }
            if (panelVisible()) {
                chanAdapter.notifyDataSetChanged();
            }
        }
    };

    private void buildPlayer() {
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setUserAgent(XtreamClient.USER_AGENT)
                .setConnectTimeoutMs(10000)
                .setReadTimeoutMs(20000)
                .setAllowCrossProtocolRedirects(true);
        // Los streams IPTV suelen traer marcas de keyframe incompletas: estas banderas lo toleran.
        DefaultExtractorsFactory extractors = new DefaultExtractorsFactory()
                .setTsExtractorFlags(DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
                        | DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS);
        // ON: usa los decodificadores del equipo y, si no tiene uno (AC3, MP2, DTS...), el de FFmpeg.
        DefaultRenderersFactory renderers = SoftwareDecoding.renderers(this);
        player = new ExoPlayer.Builder(this, renderers)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(http, extractors))
                .build();
        player.setVideoSurfaceView(surface);
        player.addListener(listener);
    }

    private void buildUi() {
        root = new FrameLayout(this);
        root.setBackgroundColor(0xFF000000);

        surface = new SurfaceView(this);
        root.addView(surface, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        root.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            @Override
            public void onLayoutChange(View v, int l, int t, int r, int bt, int ol, int ot, int or, int ob) {
                if (r - l != or - ol || bt - t != ob - ot) {
                    fitSurface();
                }
            }
        });

        spinner = new ProgressBar(this);
        root.addView(spinner, new FrameLayout.LayoutParams(Ui.dp(this, 56), Ui.dp(this, 56), Gravity.CENTER));

        status = new TextView(this);
        status.setTextColor(Ui.TEXT);
        status.setTextSize(16);
        status.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams sl = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        sl.topMargin = Ui.dp(this, 80);
        root.addView(status, sl);

        errorView = new TextView(this);
        errorView.setTextColor(Ui.TEXT);
        errorView.setTextSize(19);
        errorView.setGravity(Gravity.CENTER);
        errorView.setPadding(Ui.dp(this, 28), Ui.dp(this, 20), Ui.dp(this, 28), Ui.dp(this, 20));
        errorView.setBackground(Ui.rect(this, 0xE6000000, 14, 0, 0));
        errorView.setVisibility(View.GONE);
        root.addView(errorView, new FrameLayout.LayoutParams(
                Ui.dp(this, 640), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        banner = new TextView(this);
        banner.setTextColor(Ui.TEXT);
        banner.setTextSize(16);
        banner.setPadding(Ui.dp(this, 20), Ui.dp(this, 12), Ui.dp(this, 20), Ui.dp(this, 12));
        banner.setBackground(Ui.rect(this, 0xE6B26A00, 10, 0, 0));
        banner.setVisibility(View.GONE);
        FrameLayout.LayoutParams bnl = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        bnl.topMargin = Ui.dp(this, 28);
        root.addView(banner, bnl);

        // panel inferior con titulo / estado / progreso
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(Ui.dp(this, 48), Ui.dp(this, 24), Ui.dp(this, 48), Ui.dp(this, 28));
        panel.setBackgroundColor(0xB3000000);
        overlay = panel;
        root.addView(panel, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        title = new TextView(this);
        title.setTextColor(Ui.TEXT);
        title.setTextSize(24);
        title.setSingleLine(true);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        panel.addView(title);

        // guia (EPG) del canal en vivo: programa actual con su avance y el siguiente
        // fila "Ahora": el titulo se corta si es largo, el horario siempre se ve completo
        epgNowRow = new LinearLayout(this);
        epgNowRow.setOrientation(LinearLayout.HORIZONTAL);
        epgNowRow.setVisibility(View.GONE);
        epgNow = new TextView(this);
        epgNow.setTextColor(Ui.TEXT);
        epgNow.setTextSize(19);
        epgNow.setSingleLine(true);
        epgNow.setEllipsize(android.text.TextUtils.TruncateAt.END);
        epgNowRow.addView(epgNow, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        epgHours = new TextView(this);
        epgHours.setTextColor(Ui.TEXT);
        epgHours.setTextSize(19);
        epgHours.setSingleLine(true);
        LinearLayout.LayoutParams ehl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ehl.leftMargin = Ui.dp(this, 20);
        epgNowRow.addView(epgHours, ehl);
        LinearLayout.LayoutParams enl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        enl.topMargin = Ui.dp(this, 6);
        panel.addView(epgNowRow, enl);
        epgDesc = new TextView(this);
        epgDesc.setTextColor(Ui.MUTED);
        epgDesc.setTextSize(15);
        epgDesc.setMaxLines(2);
        epgDesc.setEllipsize(android.text.TextUtils.TruncateAt.END);
        epgDesc.setVisibility(View.GONE);
        panel.addView(epgDesc);
        epgNext = new TextView(this);
        epgNext.setTextColor(Ui.MUTED);
        epgNext.setTextSize(16);
        epgNext.setSingleLine(true);
        epgNext.setEllipsize(android.text.TextUtils.TruncateAt.END);
        epgNext.setVisibility(View.GONE);
        LinearLayout.LayoutParams exl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        exl.topMargin = Ui.dp(this, 4);
        panel.addView(epgNext, exl);

        info = new TextView(this);
        info.setTextColor(Ui.MUTED);
        info.setTextSize(16);
        LinearLayout.LayoutParams il = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        il.topMargin = Ui.dp(this, 6);
        panel.addView(info, il);

        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(1000);
        LinearLayout.LayoutParams bl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 6));
        bl.topMargin = Ui.dp(this, 10);
        panel.addView(bar, bl);

        // ---- panel lateral con la lista de canales
        chanPanel = new LinearLayout(this);
        chanPanel.setOrientation(LinearLayout.VERTICAL);
        chanPanel.setBackgroundColor(0xEE0A1722);
        chanPanel.setPadding(Ui.dp(this, 16), Ui.dp(this, 20), Ui.dp(this, 16), Ui.dp(this, 12));
        chanPanel.setVisibility(View.GONE);
        root.addView(chanPanel, new FrameLayout.LayoutParams(
                Ui.dp(this, 380), ViewGroup.LayoutParams.MATCH_PARENT, Gravity.LEFT));
        TextView ph = new TextView(this);
        ph.setText("Canales");
        ph.setTextColor(Ui.TEXT);
        ph.setTextSize(20);
        chanPanel.addView(ph);
        TextView phHint = new TextView(this);
        phHint.setText("↑ ↓ elegir   •   OK: ver   •   ATRÁS: cerrar");
        phHint.setTextColor(Ui.MUTED);
        phHint.setTextSize(13);
        LinearLayout.LayoutParams hl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hl.bottomMargin = Ui.dp(this, 10);
        chanPanel.addView(phHint, hl);
        chanAdapter = new ChanAdapter();
        chanListView = new ListView(this);
        chanListView.setDivider(null);
        chanListView.setSelector(Ui.transparent());
        chanListView.setVerticalScrollBarEnabled(false);
        chanListView.setAdapter(chanAdapter);
        chanPanel.addView(chanListView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        chanListView.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            @Override
            public void onItemClick(AdapterView<?> parent, View view, int position, long id) {
                hideChannelList();
                if (position != index) {
                    zapTo(position);
                }
            }
        });

        root.setOnTouchListener(new View.OnTouchListener() {
            @Override
            public boolean onTouch(View v, MotionEvent e) {
                if (e.getAction() == MotionEvent.ACTION_UP) {
                    if (overlay.getVisibility() == View.VISIBLE) {
                        overlay.setVisibility(View.GONE);
                    } else {
                        showOverlay();
                    }
                }
                return true;
            }
        });

        setContentView(root);
    }

    /** Ajusta la superficie al tamano del video sin deformarlo (bandas negras si hace falta). */
    private void fitSurface() {
        int w = root.getWidth();
        int hh = root.getHeight();
        if (w == 0 || hh == 0 || videoAspect <= 0) {
            return;
        }
        int sw;
        int sh;
        if ((float) w / hh > videoAspect) {
            sh = hh;
            sw = Math.round(hh * videoAspect);
        } else {
            sw = w;
            sh = Math.round(w / videoAspect);
        }
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) surface.getLayoutParams();
        if (lp.width != sw || lp.height != sh) {
            lp.width = sw;
            lp.height = sh;
            lp.gravity = Gravity.CENTER;
            surface.setLayoutParams(lp);
        }
    }

    // ------------------------------------------------------------------ reproduccion

    private void cancelTimers() {
        h.removeCallbacks(replay);
        h.removeCallbacks(loadTimeout);
        h.removeCallbacks(firstFrameCheck);
    }

    private void play() {
        cancelTimers();
        generation++;
        Stream s = queue.get(index);
        live = s.live;
        currentUrl = Playback.urlFor(s, attempt);
        gotFirstFrame = false;
        failed = false;
        title.setText(s.name);
        bar.setVisibility(live ? View.GONE : View.VISIBLE);
        errorView.setVisibility(View.GONE);
        banner.setVisibility(View.GONE);
        spinner.setVisibility(View.VISIBLE);
        status.setVisibility(View.VISIBLE);
        if (Session.devMode && live) {
            status.setText("Conectando (" + Playback.extOfUrl(currentUrl) + ")"
                    + (attempt > 0 ? " · intento " + (attempt + 1) : "") + "…");
        } else {
            status.setText(attempt > 0 ? "Reconectando…" : "Cargando…");
        }
        player.setMediaItem(MediaItem.fromUri(currentUrl));
        player.prepare();
        player.setPlayWhenReady(true);
        h.postDelayed(loadTimeout, live ? LIVE_TIMEOUT_MS : VOD_TIMEOUT_MS);
        showOverlay();
    }

    /** No arranco (error o tiempo agotado): reintenta con el otro formato o se rinde. */
    private void onPlaybackError(String why) {
        cancelTimers();
        lastError = why;
        if (!live) {
            long p = player.getCurrentPosition();
            if (p > 0) {
                resumeMs = p;
            }
        }
        attempt++;
        if (attempt < (live ? MAX_FAILS_LIVE : MAX_FAILS_VOD)) {
            player.stop();
            spinner.setVisibility(View.VISIBLE);
            status.setVisibility(View.VISIBLE);
            status.setText(Session.devMode ? "No cargó (" + why + "). Probando otro formato…" : "Reconectando…");
            h.postDelayed(replay, 800);
            return;
        }
        finalFailure(why);
    }

    /** Revisa si el canal trae video que este equipo puede mostrar. */
    private void checkTracks(Tracks tracks) {
        if (tracks == null || tracks.isEmpty() || failed) {
            return;
        }
        if (tracks.containsType(C.TRACK_TYPE_VIDEO) && !tracks.isTypeSupported(C.TRACK_TYPE_VIDEO)) {
            handleNoVideo("video no compatible con este equipo");
        }
        // Sin pista de video (posible radio) lo decide firstFrameCheck, para no cortar radios.
    }

    private void handleNoVideo(String why) {
        if (gotFirstFrame || failed) {
            return;
        }
        lastError = why;
        h.removeCallbacks(firstFrameCheck);
        if (noVideoTried < 1) {
            noVideoTried++;
            attempt++; // el siguiente intento usa el otro formato
            player.stop();
            spinner.setVisibility(View.VISIBLE);
            status.setVisibility(View.VISIBLE);
            status.setText(Session.devMode ? "Sin imagen (" + why + "). Probando otro formato…" : "Reconectando…");
            h.removeCallbacks(replay);
            h.postDelayed(replay, 500);
            return;
        }
        // Ya probamos ambos formatos: dejamos el audio (puede ser una radio) y avisamos.
        banner.setText((Session.devMode
                ? "Sin imagen: " + why + ".   OK: abrir en VLC"
                : "Este canal no muestra imagen en este equipo. " + SoftwareDecoding.hint(this))
                + "\n" + supportLine());
        banner.setVisibility(View.VISIBLE);
        failed = Session.devMode; // en modo tecnico, OK abre VLC
        if (!SoftwareDecoding.enabled(this) && !swOffered && !isFinishing()) {
            swOffered = true;
            swDialog = SoftwareDecoding.offer(this, new Runnable() {
                @Override
                public void run() {
                    enableSoftwareDecoding();
                }
            });
        }
    }

    /** El cliente acepto la decodificacion por software: rehace el reproductor y vuelve a abrir el canal. */
    private void enableSoftwareDecoding() {
        swDialog = null;
        if (player == null) {
            return;
        }
        cancelTimers();
        player.removeListener(listener);
        player.release();
        buildPlayer();
        retry();
    }

    private void finalFailure(final String why) {
        failed = true;
        player.stop(); // liberamos la conexion (cuentas de 1 conexion)
        spinner.setVisibility(View.GONE);
        status.setVisibility(View.GONE);
        final String head = live ? "No pudimos reproducir este canal en este momento."
                : "No pudimos reproducir esta película en este momento.";
        if (!Session.devMode) {
            showFailure(head, "");
            return;
        }
        final Stream s = queue.get(index);
        final int gen = generation;
        showFailure(head, "Detalle: " + why + "\nAnalizando el stream…");
        if (!live) {
            showFailure(head, "Detalle: " + why);
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                final StringBuilder sb = new StringBuilder("Detalle: " + why + "\n");
                String hint = "";
                for (int i = 0; i < 2; i++) {
                    String url = Playback.urlFor(s, i);
                    StreamProbe.Result r = StreamProbe.probe(url, 10000);
                    sb.append(Playback.extOfUrl(url)).append(": ").append(r.summary()).append('\n');
                    if (hint.length() == 0) {
                        hint = r.problemHint();
                    }
                }
                final String details = sb.toString().trim() + (hint.length() > 0 ? "\n\n" + hint : "");
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (!isFinishing() && gen == generation) {
                            showFailure(head, details);
                        }
                    }
                });
            }
        }).start();
    }

    private void showFailure(String head, String details) {
        String keys = Session.devMode
                ? "OK: abrir en VLC     ↑ ↓: otro canal     ATRÁS: volver"
                : (live ? "OK: reintentar     ↑ ↓: otro canal     ATRÁS: volver"
                        : "OK: reintentar     ATRÁS: volver");
        errorView.setText(head + (details.length() > 0 ? "\n\n" + details : "") + "\n\n" + keys
                + "\n\n" + supportLine());
        errorView.setVisibility(View.VISIBLE);
    }

    /** Datos para soporte cuando el cliente manda foto: red, canal, cuenta, hora y version. */
    private String supportLine() {
        return NetInfo.describe(this) + "\nCanal: " + queue.get(index).name + "   ·   Cuenta: " + Session.user
                + "   ·   " + new SimpleDateFormat("dd/MM HH:mm").format(new Date())
                + "   ·   " + LoginActivity.appVersion(this);
    }

    // ------------------------------------------------------------------ lista de canales

    private boolean panelVisible() {
        return chanPanel != null && chanPanel.getVisibility() == View.VISIBLE;
    }

    private void showChannelList() {
        if (!live || queue.size() < 2) {
            showOverlay();
            return;
        }
        overlay.setVisibility(View.GONE);
        chanAdapter.notifyDataSetChanged();
        chanPanel.setVisibility(View.VISIBLE);
        chanListView.requestFocus();
        chanListView.setSelection(index);
        h.removeCallbacks(hidePanel);
        h.postDelayed(hidePanel, 10000);
    }

    private void hideChannelList() {
        h.removeCallbacks(hidePanel);
        if (chanPanel != null) {
            chanPanel.setVisibility(View.GONE);
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent ev) {
        lastKey = System.currentTimeMillis();
        if (panelVisible() && ev.getAction() == KeyEvent.ACTION_DOWN) {
            h.removeCallbacks(hidePanel); // mientras se usa la lista no se cierra sola
            h.postDelayed(hidePanel, 10000);
        }
        return super.dispatchKeyEvent(ev);
    }

    @Override
    public void onBackPressed() {
        if (panelVisible()) {
            hideChannelList();
            return;
        }
        super.onBackPressed();
    }

    private final class ChanAdapter extends BaseAdapter {
        @Override
        public int getCount() {
            return queue.size();
        }

        @Override
        public Object getItem(int i) {
            return queue.get(i);
        }

        @Override
        public long getItemId(int i) {
            return i;
        }

        @Override
        public View getView(int i, View convert, ViewGroup parent) {
            LinearLayout row;
            if (convert == null) {
                row = new LinearLayout(PlayerActivity.this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(Ui.dp(PlayerActivity.this, 8), Ui.dp(PlayerActivity.this, 4),
                        Ui.dp(PlayerActivity.this, 8), Ui.dp(PlayerActivity.this, 4));
                row.setLayoutParams(new AbsListView.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(PlayerActivity.this, 62)));
                row.setBackground(Ui.states(Ui.rect(PlayerActivity.this, Ui.ACCENT, 10, 0, 0),
                        Ui.rect(PlayerActivity.this, Ui.ACCENT, 10, 0, 0), Ui.transparent()));
                TextView num = new TextView(PlayerActivity.this);
                num.setTextColor(Ui.MUTED);
                num.setTextSize(14);
                num.setGravity(Gravity.RIGHT | Gravity.CENTER_VERTICAL);
                row.addView(num, new LinearLayout.LayoutParams(Ui.dp(PlayerActivity.this, 36),
                        ViewGroup.LayoutParams.WRAP_CONTENT));
                ImageView logo = new ImageView(PlayerActivity.this);
                logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
                logo.setBackground(Ui.rect(PlayerActivity.this, Ui.LOGO_BG, 8, 0, 0));
                int lp = Ui.dp(PlayerActivity.this, 3);
                logo.setPadding(lp, lp, lp, lp);
                LinearLayout.LayoutParams ll = new LinearLayout.LayoutParams(
                        Ui.dp(PlayerActivity.this, 44), Ui.dp(PlayerActivity.this, 44));
                ll.leftMargin = Ui.dp(PlayerActivity.this, 10);
                row.addView(logo, ll);
                LinearLayout texts = new LinearLayout(PlayerActivity.this);
                texts.setOrientation(LinearLayout.VERTICAL);
                TextView name = new TextView(PlayerActivity.this);
                name.setTextSize(17);
                name.setSingleLine(true);
                name.setEllipsize(android.text.TextUtils.TruncateAt.END);
                texts.addView(name);
                TextView now = new TextView(PlayerActivity.this); // programa en curso (EPG)
                now.setTextSize(13);
                now.setTextColor(Ui.textColors(Ui.TEXT, Ui.MUTED));
                now.setSingleLine(true);
                now.setEllipsize(android.text.TextUtils.TruncateAt.END);
                now.setVisibility(View.GONE);
                texts.addView(now);
                LinearLayout.LayoutParams nl = new LinearLayout.LayoutParams(0,
                        ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
                nl.leftMargin = Ui.dp(PlayerActivity.this, 12);
                row.addView(texts, nl);
                row.setTag(new View[]{num, logo, name, now});
            } else {
                row = (LinearLayout) convert;
            }
            View[] v = (View[]) row.getTag();
            Stream st = queue.get(i);
            ((TextView) v[0]).setText(String.valueOf(i + 1));
            TextView name = (TextView) v[2];
            name.setText(st.name);
            // el canal que se esta viendo, resaltado
            name.setTextColor(Ui.textColors(Ui.TEXT, i == index ? Ui.ACCENT_LIGHT : Ui.TEXT));
            ImageLoader.load((ImageView) v[1], st.icon, 96);
            TextView now = (TextView) v[3];
            String guide = st.live ? Epg.line(st.id) : null;
            if (guide != null) {
                now.setText(guide);
                now.setVisibility(View.VISIBLE);
            } else {
                now.setVisibility(View.GONE);
            }
            return row;
        }
    }

    private void retry() {
        attempt = 0;
        noVideoTried = 0;
        play();
    }

    private void zap(int delta) {
        int n = queue.size();
        if (n < 2) {
            return;
        }
        zapTo((index + delta + n) % n);
    }

    private void zapTo(int newIndex) {
        if (newIndex < 0 || newIndex >= queue.size()) {
            return;
        }
        index = newIndex;
        attempt = 0;
        noVideoTried = 0;
        resumeMs = 0;
        // Cortamos ya y abrimos el canal nuevo con una pequena espera: da tiempo al panel de liberar
        // la conexion anterior y evita abrir uno por cada canal si se mantiene pulsado.
        cancelTimers();
        generation++;
        player.stop();
        failed = false;
        errorView.setVisibility(View.GONE);
        banner.setVisibility(View.GONE);
        title.setText(queue.get(index).name);
        spinner.setVisibility(View.VISIBLE);
        status.setVisibility(View.VISIBLE);
        status.setText("Cambiando de canal…");
        showOverlay();
        h.postDelayed(replay, 450);
    }

    private void seekBy(long deltaMs) {
        long dur = player.getDuration();
        if (dur <= 0) {
            return;
        }
        long target = Math.max(0, Math.min(player.getCurrentPosition() + deltaMs, dur - 1000));
        player.seekTo(target);
        showOverlay();
    }

    // ------------------------------------------------------------------ overlay

    private void showOverlay() {
        overlay.setVisibility(View.VISIBLE);
        updateInfo();
        h.removeCallbacks(hideOverlay);
        h.removeCallbacks(ticker);
        h.postDelayed(ticker, 500);
        h.postDelayed(hideOverlay, 4500);
    }

    private void updateInfo() {
        if (overlay.getVisibility() != View.VISIBLE) {
            h.removeCallbacks(ticker);
            return;
        }
        if (live) {
            StringBuilder sb = new StringBuilder("EN VIVO");
            if (Session.devMode) {
                sb.append("   •   ").append(Playback.extOfUrl(currentUrl));
                VideoSize vs = player.getVideoSize();
                if (vs.width > 0) {
                    sb.append("   •   ").append(vs.width).append("x").append(vs.height);
                }
            }
            sb.append("   •   ↑ ↓ cambiar canal   •   OK: lista de canales");
            info.setText(sb.toString());
            showEpg();
            return;
        }
        long pos = player.getCurrentPosition();
        long dur = player.getDuration();
        hideEpg();
        info.setText((player.isPlaying() ? "Reproduciendo" : "Pausado") + "   " + fmt(pos) + " / " + fmt(dur)
                + "   •   ← → adelantar / retroceder");
        bar.setProgress(dur > 0 ? (int) (pos * 1000L / dur) : 0);
    }

    /** Programa actual (con su avance en la barra) y siguiente del canal en vivo; nada si no hay guia. */
    private void showEpg() {
        String id = queue.get(index).id;
        XtreamClient.Program now = Epg.now(id);
        XtreamClient.Program next = Epg.next(id);
        if (now != null) {
            epgNow.setText("Ahora: " + now.title);
            epgHours.setText(Epg.hours(now));
            epgNowRow.setVisibility(View.VISIBLE);
            epgDesc.setText(now.description);
            epgDesc.setVisibility(now.description.length() > 0 ? View.VISIBLE : View.GONE);
            bar.setProgress(Math.round(Epg.progress(now) * 1000));
            bar.setVisibility(View.VISIBLE);
        } else {
            epgNowRow.setVisibility(View.GONE);
            epgDesc.setVisibility(View.GONE);
            bar.setVisibility(View.GONE);
        }
        if (next != null) {
            epgNext.setText("Después: " + Epg.startTime(next) + "   " + next.title);
            epgNext.setVisibility(View.VISIBLE);
        } else {
            epgNext.setVisibility(View.GONE);
        }
    }

    private void hideEpg() {
        epgNowRow.setVisibility(View.GONE);
        epgDesc.setVisibility(View.GONE);
        epgNext.setVisibility(View.GONE);
    }

    private static String fmt(long ms) {
        if (ms < 0) {
            ms = 0;
        }
        long s = ms / 1000;
        long hh = s / 3600;
        long mm = (s % 3600) / 60;
        long ss = s % 60;
        return hh > 0 ? String.format(Locale.US, "%d:%02d:%02d", hh, mm, ss)
                : String.format(Locale.US, "%02d:%02d", mm, ss);
    }

    // ------------------------------------------------------------------ control remoto

    private void togglePause() {
        if (live) {
            showOverlay();
            return;
        }
        if (player.isPlaying()) {
            player.pause();
        } else {
            player.play();
        }
        showOverlay();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent ev) {
        boolean ok = keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER;
        if (ok && failed && ev.getRepeatCount() == 0) {
            if (Session.devMode) {
                Stream s = queue.get(index);
                Playback.launchExternal(this, Playback.urlFor(s, 0), s.name);
            } else {
                retry();
            }
            return true;
        }
        if (panelVisible()) {
            if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) {
                hideChannelList();
                return true;
            }
            return super.onKeyDown(keyCode, ev);
        }
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
                if (ev.getRepeatCount() == 0) {
                    if (live) {
                        showChannelList();
                    } else {
                        togglePause();
                    }
                }
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                if (ev.getRepeatCount() == 0) {
                    togglePause();
                }
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY:
                if (!live) {
                    player.play();
                }
                showOverlay();
                return true;
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                if (!live) {
                    player.pause();
                }
                showOverlay();
                return true;
            case KeyEvent.KEYCODE_MEDIA_STOP:
                finish();
                return true;
            case KeyEvent.KEYCODE_DPAD_UP:
            case KeyEvent.KEYCODE_CHANNEL_UP:
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                if (live) {
                    zap(-1);
                } else {
                    showOverlay();
                }
                return true;
            case KeyEvent.KEYCODE_DPAD_DOWN:
            case KeyEvent.KEYCODE_CHANNEL_DOWN:
            case KeyEvent.KEYCODE_MEDIA_NEXT:
                if (live) {
                    zap(1);
                } else {
                    showOverlay();
                }
                return true;
            case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_MEDIA_REWIND:
            case KeyEvent.KEYCODE_DPAD_RIGHT:
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                if (live) {
                    showOverlay();
                    return true;
                }
                long now = System.currentTimeMillis();
                if (ev.getRepeatCount() > 0 && now - lastSeekAt < 300) {
                    return true; // al mantener pulsado, limitamos la frecuencia
                }
                lastSeekAt = now;
                boolean back = keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_MEDIA_REWIND;
                long step = ev.getRepeatCount() > 2 ? 30000 : 10000;
                seekBy(back ? -step : step);
                return true;
            default:
                return super.onKeyDown(keyCode, ev);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        h.removeCallbacksAndMessages(null);
        Epg.removeListener(epgListener);
        if (stillDialog != null) {
            stillDialog.setOnDismissListener(null);
            stillDialog.dismiss();
            stillDialog = null;
        }
        if (swDialog != null) {
            swDialog.dismiss();
            swDialog = null;
        }
        if (player != null) {
            player.removeListener(listener);
            player.release();
            player = null;
        }
        finish(); // al salir de la app el streaming no sigue en segundo plano
    }
}
