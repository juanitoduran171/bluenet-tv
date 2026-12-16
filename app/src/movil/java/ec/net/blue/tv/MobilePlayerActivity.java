package ec.net.blue.tv;

import android.app.Activity;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.Log;
import android.view.Gravity;
import android.view.OrientationEventListener;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.AbsListView;
import android.widget.AdapterView;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.SeekBar;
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
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;

import ec.net.blue.tv.XtreamClient.Stream;

/**
 * Reproductor del celular. Vertical: video arriba y la lista (canales o episodios) debajo.
 * Horizontal: pantalla completa. La logica de reproduccion (reintentos, formato alterno, canales sin
 * imagen) es la misma del reproductor de TV.
 */
public class MobilePlayerActivity extends Activity {

    /** Lista de reproduccion (categoria o temporada) y posicion. */
    static List<Stream> queue;
    static int index;
    /** Categoria desde la que se abrio ("*" = Todos), para retomar el ultimo canal. */
    static String queueCategory = "*";

    private static final int LIVE_TIMEOUT_MS = 15000;
    private static final int VOD_TIMEOUT_MS = 30000;
    private static final int FIRST_FRAME_MS = 8000;
    private static final int MAX_FAILS_LIVE = 3;
    private static final int MAX_FAILS_VOD = 2;
    private static final int CONTROLS_MS = 3500;

    /**
     * Algunos celulares (ROMs con decodificador de video defectuoso) fallan con el decodificador de
     * hardware. Si pasa, usamos el de software (mas lento pero compatible) mientras la app siga abierta.
     */
    private static boolean softwareVideo;

    private ExoPlayer player;
    private LinearLayout column;
    private FrameLayout videoBox;
    private TextureView surface;
    private ProgressBar spinner;
    private TextView status;
    private LinearLayout errorBox;
    private TextView errorText;
    private TextView banner;
    private FrameLayout controls;
    private TextView ctrlTitle;
    private ImageView playPause;
    private LinearLayout vodButtons;
    private SeekBar seek;
    private TextView timeText;
    private TextView liveBadge;
    private ImageView fullBtn;
    private LinearLayout below;
    private TextView title;
    private TextView subtitle;
    private LinearLayout epgBox;     // guia (EPG) del canal en vivo, debajo del titulo
    private LinearLayout epgNowRow;
    private TextView epgNow;
    private TextView epgHours;
    private ProgressBar epgBar;
    private TextView epgDesc;
    private TextView epgNext;
    private ListView list;
    private QueueAdapter adapter;

    private boolean live;
    private boolean landscape;
    private int attempt;
    private int noVideoTried;
    private long resumeMs;
    private boolean failed;
    private boolean gotFirstFrame;
    private boolean seeking;
    private boolean stoppedInBackground;
    private String currentUrl = "";
    private float videoAspect;
    private int generation;
    /** Orientacion pedida con el boton de pantalla completa; se libera al girar el celular a esa posicion. */
    private int forced = -1;
    private OrientationEventListener orientationWatch;

    private final Handler h = new Handler(Looper.getMainLooper());

    private final Runnable hideControls = new Runnable() {
        @Override
        public void run() {
            if (player != null && (player.isPlaying() || live) && !seeking && !failed) {
                controls.setVisibility(View.GONE);
            }
        }
    };
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            updateTime();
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
                errorBox.setVisibility(View.GONE);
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
                scheduleHide();
            } else if (state == Player.STATE_ENDED) {
                if (live) {
                    h.postDelayed(replay, 1000); // un canal en vivo no deberia terminar: reconecta
                } else if (queue.get(index).type == XtreamClient.TYPE_EPISODE && index + 1 < queue.size()) {
                    selectItem(index + 1); // serie: sigue con el proximo episodio
                } else {
                    finish();
                }
            }
        }

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            playPause.setImageResource(isPlaying ? R.drawable.ic_pause : R.drawable.ic_play);
            if (isPlaying) {
                scheduleHide();
            }
        }

        @Override
        public void onPlayerError(PlaybackException e) {
            Log.w(Config.TAG, "player: " + e.getErrorCodeName(), e);
            if (!softwareVideo && !gotFirstFrame
                    && (e.errorCode == PlaybackException.ERROR_CODE_DECODING_FAILED
                    || e.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED)) {
                Log.w(Config.TAG, "decodificador de video con fallas: se usa el de software");
                softwareVideo = true;
                rebuildPlayer();
                play();
                return;
            }
            if (live && e.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
                player.seekToDefaultPosition();
                player.prepare();
                return;
            }
            onPlaybackError(e.getErrorCodeName());
        }

        @Override
        public void onTracksChanged(Tracks tracks) {
            StringBuilder sb = new StringBuilder("pistas:");
            for (Tracks.Group g : tracks.getGroups()) {
                for (int i = 0; i < g.length; i++) {
                    androidx.media3.common.Format f = g.getTrackFormat(i);
                    sb.append(" [").append(f.sampleMimeType).append(' ').append(f.codecs).append(' ')
                            .append(f.width).append('x').append(f.height)
                            .append(g.isTrackSupported(i) ? " ok" : " NO").append(']');
                }
            }
            Log.i(Config.TAG, sb.toString());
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
                Session.extOk.put(queue.get(index).id, Playback.extOfUrl(currentUrl));
                Session.saveLastChannel(MobilePlayerActivity.this, queue.get(index).id, queueCategory);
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
        MobileUi.darkBars(this);
        MobileUi.routeBack(this);
        buildUi();
        applyOrientation(getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE);
        buildPlayer();
        play();
        orientationWatch = new OrientationEventListener(this) {
            @Override
            public void onOrientationChanged(int deg) {
                if (forced < 0 || deg == ORIENTATION_UNKNOWN) {
                    return;
                }
                boolean physLandscape = (deg > 60 && deg < 120) || (deg > 240 && deg < 300);
                boolean physPortrait = deg < 30 || deg > 330;
                boolean wantLandscape = forced == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
                if ((wantLandscape && physLandscape) || (!wantLandscape && physPortrait)) {
                    // el celular ya esta en esa posicion: vuelve a girar solo con el sensor
                    forced = -1;
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_FULL_USER);
                }
            }
        };
    }

    private void buildPlayer() {
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setUserAgent(XtreamClient.USER_AGENT)
                .setConnectTimeoutMs(10000)
                .setReadTimeoutMs(20000)
                .setAllowCrossProtocolRedirects(true);
        DefaultExtractorsFactory extractors = new DefaultExtractorsFactory()
                // FLAG_ALLOW_NON_IDR_KEYFRAMES: algunos canales nunca mandan cuadros IDR (p. ej. 24 Horas);
                // sin esta opcion solo se escucha el audio.
                .setTsExtractorFlags(DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
                        | DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS);
        // decodificadores del equipo y, si no tiene uno (AC3, MP2, DTS...), el de FFmpeg
        DefaultRenderersFactory renderers = SoftwareDecoding.renderers(this)
                .setMediaCodecSelector(CODEC_SELECTOR);
        player = new ExoPlayer.Builder(this, renderers)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(http, extractors))
                .build();
        player.setVideoTextureView(surface);
        player.addListener(listener);
    }

    /** Con softwareVideo, pone primero los decodificadores de video por software. */
    private static final MediaCodecSelector CODEC_SELECTOR = new MediaCodecSelector() {
        @Override
        public List<MediaCodecInfo> getDecoderInfos(String mime, boolean secure, boolean tunneling)
                throws MediaCodecUtil.DecoderQueryException {
            List<MediaCodecInfo> all = MediaCodecSelector.DEFAULT.getDecoderInfos(mime, secure, tunneling);
            if (!softwareVideo || mime == null || !mime.startsWith("video/")) {
                return all;
            }
            List<MediaCodecInfo> sorted = new ArrayList<MediaCodecInfo>();
            for (MediaCodecInfo i : all) {
                if (i.softwareOnly) {
                    sorted.add(i);
                }
            }
            for (MediaCodecInfo i : all) {
                if (!i.softwareOnly) {
                    sorted.add(i);
                }
            }
            return sorted;
        }
    };

    private android.app.AlertDialog swDialog;
    private boolean swOffered; // la pregunta de decodificacion por software sale una vez por reproductor

    private void rebuildPlayer() {
        cancelTimers();
        if (player != null) {
            player.removeListener(listener);
            player.release();
            player = null;
        }
        buildPlayer();
    }

    // ------------------------------------------------------------------ interfaz

    private void buildUi() {
        final Context c = this;
        column = new LinearLayout(c);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setBackgroundColor(Ui.BG);

        videoBox = new FrameLayout(c);
        videoBox.setBackgroundColor(0xFF000000);
        column.addView(videoBox, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0));

        surface = new TextureView(c);
        videoBox.addView(surface, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        videoBox.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            @Override
            public void onLayoutChange(View v, int l, int t, int r, int bt, int ol, int ot, int or, int ob) {
                if (r - l != or - ol || bt - t != ob - ot) {
                    fitSurface();
                }
            }
        });

        spinner = new ProgressBar(c);
        videoBox.addView(spinner, new FrameLayout.LayoutParams(Ui.dp(c, 44), Ui.dp(c, 44), Gravity.CENTER));

        status = MobileUi.text(c, 14, Ui.TEXT);
        status.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams sl = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        sl.topMargin = Ui.dp(c, 56);
        videoBox.addView(status, sl);

        banner = MobileUi.text(c, 13, Ui.TEXT);
        banner.setPadding(Ui.dp(c, 12), Ui.dp(c, 8), Ui.dp(c, 12), Ui.dp(c, 8));
        banner.setBackground(Ui.rect(c, 0xE6B26A00, 8, 0, 0));
        banner.setVisibility(View.GONE);
        FrameLayout.LayoutParams bnl = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        bnl.bottomMargin = Ui.dp(c, 52);
        videoBox.addView(banner, bnl);

        // ---- controles sobre el video (aparecen al tocar)
        controls = new FrameLayout(c);
        controls.setBackgroundColor(0x66000000);
        videoBox.addView(controls, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout topRow = new LinearLayout(c);
        topRow.setOrientation(LinearLayout.HORIZONTAL);
        topRow.setGravity(Gravity.CENTER_VERTICAL);
        topRow.setPadding(Ui.dp(c, 4), Ui.dp(c, 4), Ui.dp(c, 12), 0);
        ImageView back = MobileUi.iconButton(c, R.drawable.ic_back, 44, 10);
        back.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                onBackPressed();
            }
        });
        topRow.addView(back);
        ctrlTitle = MobileUi.text(c, 16, Ui.TEXT);
        ctrlTitle.setSingleLine(true);
        ctrlTitle.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams ctl = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        ctl.leftMargin = Ui.dp(c, 4);
        topRow.addView(ctrlTitle, ctl);
        controls.addView(topRow, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

        vodButtons = new LinearLayout(c);
        vodButtons.setOrientation(LinearLayout.HORIZONTAL);
        vodButtons.setGravity(Gravity.CENTER);
        ImageView rew = MobileUi.iconButton(c, R.drawable.ic_rewind, 52, 12);
        rew.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                seekBy(-10000);
            }
        });
        playPause = MobileUi.iconButton(c, R.drawable.ic_pause, 64, 12);
        playPause.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                togglePause();
            }
        });
        ImageView fwd = MobileUi.iconButton(c, R.drawable.ic_forward, 52, 12);
        fwd.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                seekBy(10000);
            }
        });
        vodButtons.addView(rew);
        LinearLayout.LayoutParams ppl = new LinearLayout.LayoutParams(Ui.dp(c, 64), Ui.dp(c, 64));
        ppl.leftMargin = Ui.dp(c, 28);
        ppl.rightMargin = Ui.dp(c, 28);
        vodButtons.addView(playPause, ppl);
        vodButtons.addView(fwd);
        controls.addView(vodButtons, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        LinearLayout bottomRow = new LinearLayout(c);
        bottomRow.setOrientation(LinearLayout.HORIZONTAL);
        bottomRow.setGravity(Gravity.CENTER_VERTICAL);
        bottomRow.setPadding(Ui.dp(c, 12), 0, Ui.dp(c, 2), 0);
        liveBadge = MobileUi.text(c, 12, Ui.TEXT);
        liveBadge.setText("● EN VIVO");
        liveBadge.setPadding(Ui.dp(c, 8), Ui.dp(c, 2), Ui.dp(c, 8), Ui.dp(c, 2));
        liveBadge.setBackground(Ui.rect(c, 0xCCD32F2F, 4, 0, 0));
        bottomRow.addView(liveBadge);
        timeText = MobileUi.text(c, 12, Ui.TEXT);
        bottomRow.addView(timeText);
        seek = new SeekBar(c);
        seek.setMax(1000);
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar s, int p, boolean fromUser) {
                if (fromUser && player != null) {
                    long dur = player.getDuration();
                    if (dur > 0) {
                        timeText.setText(fmt(dur * p / 1000) + " / " + fmt(dur));
                    }
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar s) {
                seeking = true;
                h.removeCallbacks(hideControls);
            }

            @Override
            public void onStopTrackingTouch(SeekBar s) {
                seeking = false;
                if (player != null) {
                    long dur = player.getDuration();
                    if (dur > 0) {
                        player.seekTo(Math.min(dur - 1000, dur * s.getProgress() / 1000));
                    }
                }
                scheduleHide();
            }
        });
        bottomRow.addView(seek, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        View spacer = new View(c);
        bottomRow.addView(spacer, new LinearLayout.LayoutParams(0, 1, 0f));
        fullBtn = MobileUi.iconButton(c, R.drawable.ic_fullscreen, 44, 10);
        fullBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                toggleFullscreen();
            }
        });
        bottomRow.addView(fullBtn);
        controls.addView(bottomRow, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 48), Gravity.BOTTOM));

        // ---- mensaje de error sobre el video
        errorBox = new LinearLayout(c);
        errorBox.setOrientation(LinearLayout.VERTICAL);
        errorBox.setGravity(Gravity.CENTER);
        errorBox.setBackgroundColor(0xE6000000);
        errorBox.setPadding(Ui.dp(c, 20), Ui.dp(c, 12), Ui.dp(c, 20), Ui.dp(c, 12));
        errorBox.setVisibility(View.GONE);
        errorText = MobileUi.text(c, 14, Ui.TEXT);
        errorText.setGravity(Gravity.CENTER);
        errorBox.addView(errorText);
        TextView retry = MobileUi.button(c, "Reintentar", true);
        retry.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                attempt = 0;
                noVideoTried = 0;
                play();
            }
        });
        LinearLayout.LayoutParams rl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, Ui.dp(c, 44));
        rl.topMargin = Ui.dp(c, 12);
        errorBox.addView(retry, rl);
        videoBox.addView(errorBox, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        videoBox.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (controls.getVisibility() == View.VISIBLE) {
                    controls.setVisibility(View.GONE);
                } else {
                    showControls();
                }
            }
        });
        controls.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                controls.setVisibility(View.GONE);
            }
        });

        // ---- debajo del video (solo en vertical): titulo y lista
        below = new LinearLayout(c);
        below.setOrientation(LinearLayout.VERTICAL);
        column.addView(below, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        title = MobileUi.text(c, 19, Ui.TEXT);
        title.setPadding(Ui.dp(c, 16), Ui.dp(c, 14), Ui.dp(c, 16), 0);
        below.addView(title);
        subtitle = MobileUi.text(c, 13, Ui.MUTED);
        subtitle.setPadding(Ui.dp(c, 16), Ui.dp(c, 2), Ui.dp(c, 16), Ui.dp(c, 10));
        below.addView(subtitle);
        epgBox = new LinearLayout(c);
        epgBox.setOrientation(LinearLayout.VERTICAL);
        epgBox.setPadding(Ui.dp(c, 16), 0, Ui.dp(c, 16), Ui.dp(c, 10));
        epgBox.setVisibility(View.GONE);
        // fila "Ahora": el titulo se corta si es largo, el horario siempre se ve completo
        epgNowRow = new LinearLayout(c);
        epgNowRow.setOrientation(LinearLayout.HORIZONTAL);
        epgNow = MobileUi.text(c, 15, Ui.TEXT);
        epgNow.setSingleLine(true);
        epgNow.setEllipsize(TextUtils.TruncateAt.END);
        epgNowRow.addView(epgNow, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        epgHours = MobileUi.text(c, 15, Ui.TEXT);
        epgHours.setSingleLine(true);
        LinearLayout.LayoutParams ehl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ehl.leftMargin = Ui.dp(c, 10);
        epgNowRow.addView(epgHours, ehl);
        epgBox.addView(epgNowRow);
        epgBar = new ProgressBar(c, null, android.R.attr.progressBarStyleHorizontal);
        epgBar.setMax(1000);
        LinearLayout.LayoutParams ebl = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 4));
        ebl.topMargin = Ui.dp(c, 6);
        ebl.bottomMargin = Ui.dp(c, 4);
        epgBox.addView(epgBar, ebl);
        epgDesc = MobileUi.text(c, 13, Ui.MUTED);
        epgDesc.setMaxLines(3);
        epgDesc.setEllipsize(TextUtils.TruncateAt.END);
        epgBox.addView(epgDesc);
        epgNext = MobileUi.text(c, 13, Ui.MUTED);
        epgNext.setSingleLine(true);
        epgNext.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams enl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        enl.topMargin = Ui.dp(c, 4);
        epgBox.addView(epgNext, enl);
        below.addView(epgBox);
        below.addView(MobileUi.divider(c));

        adapter = new QueueAdapter();
        list = new ListView(c);
        list.setDivider(null);
        list.setSelector(Ui.transparent());
        list.setAdapter(adapter);
        list.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            @Override
            public void onItemClick(AdapterView<?> p, View v, int pos, long id) {
                if (pos != index) {
                    selectItem(pos);
                }
            }
        });
        below.addView(list, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        Ui.fitSystemBars(column);
        setContentView(column);
    }

    /** Vertical: video 16:9 arriba y la lista debajo. Horizontal: solo el video, sin barras del sistema. */
    private void applyOrientation(boolean land) {
        landscape = land;
        int screenW = getResources().getDisplayMetrics().widthPixels;
        LinearLayout.LayoutParams vl = (LinearLayout.LayoutParams) videoBox.getLayoutParams();
        if (land) {
            vl.height = 0;
            vl.weight = 1f;
            below.setVisibility(View.GONE);
            column.setBackgroundColor(0xFF000000);
        } else {
            vl.height = screenW * 9 / 16;
            vl.weight = 0f;
            below.setVisibility(View.VISIBLE);
            column.setBackgroundColor(Ui.BG);
        }
        videoBox.setLayoutParams(vl);
        MobileUi.immersive(this, land);
        if (land) {
            column.setOnApplyWindowInsetsListener(null);
            column.setPadding(0, 0, 0, 0);
        } else {
            Ui.fitSystemBars(column);
        }
        ctrlTitle.setVisibility(land ? View.VISIBLE : View.INVISIBLE);
        fullBtn.setImageResource(land ? R.drawable.ic_fullscreen_exit : R.drawable.ic_fullscreen);
        fitSurface();
    }

    @Override
    public void onConfigurationChanged(Configuration cfg) {
        super.onConfigurationChanged(cfg);
        applyOrientation(cfg.orientation == Configuration.ORIENTATION_LANDSCAPE);
    }

    private void toggleFullscreen() {
        forced = landscape ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        setRequestedOrientation(forced);
        if (orientationWatch != null && orientationWatch.canDetectOrientation()) {
            orientationWatch.enable();
        }
    }

    /** Ajusta la superficie al tamano del video sin deformarlo. */
    private void fitSurface() {
        int w = videoBox.getWidth();
        int hh = videoBox.getHeight();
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

    private void showControls() {
        controls.setVisibility(View.VISIBLE);
        updateTime();
        h.removeCallbacks(ticker);
        h.postDelayed(ticker, 500);
        scheduleHide();
    }

    private void scheduleHide() {
        h.removeCallbacks(hideControls);
        h.postDelayed(hideControls, CONTROLS_MS);
    }

    private void updateTime() {
        if (controls.getVisibility() != View.VISIBLE || player == null) {
            h.removeCallbacks(ticker);
            return;
        }
        if (live || seeking) {
            return;
        }
        long pos = player.getCurrentPosition();
        long dur = player.getDuration();
        if (dur > 0) {
            timeText.setText(fmt(pos) + " / " + fmt(dur));
            seek.setProgress((int) (pos * 1000L / dur));
        } else {
            timeText.setText(fmt(pos));
        }
    }

    /** Programa actual (con avance y descripcion) y siguiente del canal en vivo; nada si no tiene guia. */
    private void showEpg() {
        Stream s = queue.get(index);
        XtreamClient.Program now = s.live ? Epg.now(s.id) : null;
        XtreamClient.Program next = s.live ? Epg.next(s.id) : null;
        ctrlTitle.setText(now != null ? s.name + "   ·   " + now.title : s.name);
        if (now == null && next == null) {
            epgBox.setVisibility(View.GONE);
            return;
        }
        epgBox.setVisibility(View.VISIBLE);
        if (now != null) {
            epgNow.setText("Ahora: " + now.title);
            epgHours.setText(Epg.hours(now));
            epgBar.setProgress(Math.round(Epg.progress(now) * 1000));
            epgDesc.setText(now.description);
        }
        epgNowRow.setVisibility(now != null ? View.VISIBLE : View.GONE);
        epgBar.setVisibility(now != null ? View.VISIBLE : View.GONE);
        epgDesc.setVisibility(now != null && now.description.length() > 0 ? View.VISIBLE : View.GONE);
        epgNext.setText(next != null ? "Después: " + Epg.startTime(next) + "   " + next.title : "");
        epgNext.setVisibility(next != null ? View.VISIBLE : View.GONE);
    }

    /** Llega la guia (de este canal o de la lista): repinta; cada 30 s avanza la barra del programa. */
    private final Epg.Listener epgListener = new Epg.Listener() {
        @Override
        public void onEpg() {
            if (queue == null || queue.isEmpty() || epgBox == null) {
                return;
            }
            showEpg();
            adapter.notifyDataSetChanged();
        }
    };
    private final Runnable epgTick = new Runnable() {
        @Override
        public void run() {
            epgListener.onEpg();
            h.postDelayed(this, 30000);
        }
    };

    private void refreshTexts() {
        Stream s = queue.get(index);
        title.setText(s.name);
        ctrlTitle.setText(s.name);
        if (s.live) {
            subtitle.setText(queue.size() > 1 ? "EN VIVO   ·   " + queue.size() + " canales en esta lista" : "EN VIVO");
        } else if (s.type == XtreamClient.TYPE_EPISODE) {
            subtitle.setText("Episodio " + (index + 1) + " de " + queue.size());
        } else {
            subtitle.setText("Película");
        }
        showEpg();
        liveBadge.setVisibility(s.live ? View.VISIBLE : View.GONE);
        timeText.setVisibility(s.live ? View.GONE : View.VISIBLE);
        seek.setVisibility(s.live ? View.INVISIBLE : View.VISIBLE);
        vodButtons.setVisibility(s.live ? View.GONE : View.VISIBLE);
        list.setVisibility(queue.size() > 1 ? View.VISIBLE : View.GONE);
        adapter.notifyDataSetChanged();
        int first = list.getFirstVisiblePosition();
        int last = list.getLastVisiblePosition();
        if (index < first || index > last) {
            list.setSelection(Math.max(0, index - 2));
        }
    }

    // ------------------------------------------------------------------ reproduccion

    private void cancelTimers() {
        h.removeCallbacks(replay);
        h.removeCallbacks(loadTimeout);
        h.removeCallbacks(firstFrameCheck);
    }

    private void play() {
        if (player == null) {
            return;
        }
        cancelTimers();
        generation++;
        Stream s = queue.get(index);
        live = s.live;
        currentUrl = Playback.urlFor(s, attempt);
        Log.i(Config.TAG, "reproducir: intento " + attempt + " formato " + Playback.extOfUrl(currentUrl));
        gotFirstFrame = false;
        failed = false;
        refreshTexts();
        errorBox.setVisibility(View.GONE);
        banner.setVisibility(View.GONE);
        spinner.setVisibility(View.VISIBLE);
        status.setVisibility(View.VISIBLE);
        status.setText(attempt > 0 ? "Reconectando…" : "Cargando…");
        player.setMediaItem(MediaItem.fromUri(currentUrl));
        player.prepare();
        player.setPlayWhenReady(true);
        h.postDelayed(loadTimeout, live ? LIVE_TIMEOUT_MS : VOD_TIMEOUT_MS);
        showControls();
    }

    /** Cambia de canal/episodio con una pequena espera (libera la conexion anterior en el panel). */
    private void selectItem(int newIndex) {
        if (newIndex < 0 || newIndex >= queue.size() || player == null) {
            return;
        }
        index = newIndex;
        attempt = 0;
        noVideoTried = 0;
        resumeMs = 0;
        cancelTimers();
        generation++;
        player.stop();
        failed = false;
        refreshTexts();
        errorBox.setVisibility(View.GONE);
        banner.setVisibility(View.GONE);
        spinner.setVisibility(View.VISIBLE);
        status.setVisibility(View.VISIBLE);
        status.setText(queue.get(index).live ? "Cambiando de canal…" : "Cargando…");
        h.postDelayed(replay, 450);
    }

    private void onPlaybackError(String why) {
        cancelTimers();
        if (!live && player != null) {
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
            status.setText("Reconectando…");
            h.postDelayed(replay, 800);
            return;
        }
        Log.w(Config.TAG, "sin reproducir: " + why);
        failed = true;
        player.stop(); // libera la conexion (cuentas de 1 conexion)
        spinner.setVisibility(View.GONE);
        status.setVisibility(View.GONE);
        controls.setVisibility(View.GONE);
        errorText.setText((live ? "No pudimos reproducir este canal en este momento."
                : "No pudimos reproducir este contenido en este momento.")
                + (Session.devMode ? "\nDetalle: " + why : "") + "\n\n" + supportLine());
        errorBox.setVisibility(View.VISIBLE);
    }

    private void checkTracks(Tracks tracks) {
        if (tracks == null || tracks.isEmpty() || failed) {
            return;
        }
        if (tracks.containsType(C.TRACK_TYPE_VIDEO) && !tracks.isTypeSupported(C.TRACK_TYPE_VIDEO)) {
            handleNoVideo("video no compatible con este equipo");
        }
    }

    private void handleNoVideo(String why) {
        if (gotFirstFrame || failed) {
            return;
        }
        h.removeCallbacks(firstFrameCheck);
        if (noVideoTried < 1) {
            noVideoTried++;
            attempt++; // el siguiente intento usa el otro formato
            player.stop();
            spinner.setVisibility(View.VISIBLE);
            status.setVisibility(View.VISIBLE);
            status.setText("Reconectando…");
            h.removeCallbacks(replay);
            h.postDelayed(replay, 500);
            return;
        }
        // ya probamos ambos formatos: dejamos el audio (puede ser una radio) y avisamos
        String tip = SoftwareDecoding.hint(this);
        banner.setText("Este canal no muestra imagen en este equipo." + (tip.length() > 0 ? "\n" + tip : "")
                + (Session.devMode ? "\n" + why : ""));
        banner.setVisibility(View.VISIBLE);
        if (!SoftwareDecoding.enabled(this) && !swOffered && !isFinishing()) {
            swOffered = true;
            swDialog = SoftwareDecoding.offer(this, new Runnable() {
                @Override
                public void run() {
                    swDialog = null;
                    if (player == null) {
                        return;
                    }
                    // el cliente acepto: reproductor nuevo con FFmpeg y se vuelve a abrir el canal
                    rebuildPlayer();
                    attempt = 0;
                    noVideoTried = 0;
                    play();
                }
            });
        }
    }

    private void togglePause() {
        if (player == null) {
            return;
        }
        if (player.isPlaying()) {
            player.pause();
            h.removeCallbacks(hideControls); // en pausa los controles quedan a la vista
        } else {
            player.play();
        }
        showControls();
    }

    private void seekBy(long deltaMs) {
        if (player == null) {
            return;
        }
        long dur = player.getDuration();
        if (dur <= 0) {
            return;
        }
        long target = Math.max(0, Math.min(player.getCurrentPosition() + deltaMs, dur - 1000));
        player.seekTo(target);
        showControls();
    }

    /** Datos para soporte (el cliente manda captura): red, canal, cuenta, hora y version. */
    private String supportLine() {
        return NetInfo.describe(this) + "\n" + queue.get(index).name + "   ·   Cuenta: " + Session.user
                + "   ·   " + new SimpleDateFormat("dd/MM HH:mm").format(new Date())
                + "   ·   " + LoginActivity.appVersion(this);
    }

    private static String fmt(long ms) {
        if (ms < 0) {
            ms = 0;
        }
        long s = ms / 1000;
        long hh = s / 3600;
        long mm = (s % 3600) / 60;
        long ss = s % 60;
        return hh > 0 ? String.format("%d:%02d:%02d", hh, mm, ss) : String.format("%d:%02d", mm, ss);
    }

    // ------------------------------------------------------------------ ciclo de vida

    @Override
    public void onBackPressed() {
        if (landscape) {
            // ATRAS en pantalla completa: vuelve a vertical
            forced = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
            setRequestedOrientation(forced);
            if (orientationWatch != null && orientationWatch.canDetectOrientation()) {
                orientationWatch.enable();
            }
            return;
        }
        finish();
    }

    @Override
    protected void onStart() {
        super.onStart();
        Epg.addListener(epgListener);
        h.removeCallbacks(epgTick);
        h.postDelayed(epgTick, 30000);
        if (stoppedInBackground && player == null) {
            // volvio a la app con una pelicula/episodio: sigue donde quedo
            stoppedInBackground = false;
            buildPlayer();
            attempt = 0;
            play();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        h.removeCallbacksAndMessages(null);
        Epg.removeListener(epgListener);
        if (orientationWatch != null) {
            orientationWatch.disable();
        }
        if (swDialog != null) {
            swDialog.dismiss();
            swDialog = null;
        }
        boolean wasLive = live;
        if (player != null) {
            if (!wasLive) {
                long p = player.getCurrentPosition();
                if (p > 0) {
                    resumeMs = p;
                }
            }
            player.removeListener(listener);
            player.release();
            player = null;
        }
        if (wasLive || isFinishing()) {
            finish(); // en vivo no sigue en segundo plano: al volver, el menu
        } else {
            stoppedInBackground = true;
        }
    }

    // ------------------------------------------------------------------ lista debajo del video

    private final class QueueAdapter extends BaseAdapter {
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
            Context c = MobilePlayerActivity.this;
            LinearLayout row;
            if (convert == null) {
                row = new LinearLayout(c);
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(Ui.dp(c, 12), Ui.dp(c, 6), Ui.dp(c, 12), Ui.dp(c, 6));
                row.setLayoutParams(new AbsListView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 64)));
                TextView num = MobileUi.text(c, 13, Ui.MUTED);
                num.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
                row.addView(num, new LinearLayout.LayoutParams(Ui.dp(c, 28), ViewGroup.LayoutParams.WRAP_CONTENT));
                ImageView logo = new ImageView(c);
                logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
                logo.setBackground(Ui.rect(c, Ui.LOGO_BG, 6, 0, 0));
                int p = Ui.dp(c, 3);
                logo.setPadding(p, p, p, p);
                LinearLayout.LayoutParams ll = new LinearLayout.LayoutParams(Ui.dp(c, 64), Ui.dp(c, 48));
                ll.leftMargin = Ui.dp(c, 10);
                row.addView(logo, ll);
                LinearLayout texts = new LinearLayout(c);
                texts.setOrientation(LinearLayout.VERTICAL);
                TextView name = MobileUi.text(c, 15, Ui.TEXT);
                name.setSingleLine(true);
                name.setEllipsize(TextUtils.TruncateAt.END);
                texts.addView(name);
                TextView guide = MobileUi.text(c, 12, Ui.MUTED); // EPG: solo el programa actual
                guide.setSingleLine(true);
                guide.setEllipsize(TextUtils.TruncateAt.END);
                guide.setVisibility(View.GONE);
                texts.addView(guide);
                LinearLayout.LayoutParams nl = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
                nl.leftMargin = Ui.dp(c, 12);
                row.addView(texts, nl);
                row.setTag(new View[]{num, logo, name, guide});
            } else {
                row = (LinearLayout) convert;
            }
            View[] v = (View[]) row.getTag();
            Stream st = queue.get(i);
            boolean current = i == index;
            row.setBackground(current ? Ui.rect(c, 0x330080B3, 0, 0, 0) : MobileUi.ripple(c, 0, 0));
            ((TextView) v[0]).setText(String.valueOf(i + 1));
            TextView name = (TextView) v[2];
            name.setText(st.name);
            name.setTextColor(current ? Ui.ACCENT_LIGHT : Ui.TEXT);
            ImageView logo = (ImageView) v[1];
            logo.setVisibility(st.icon.length() > 0 ? View.VISIBLE : View.GONE);
            ImageLoader.load(logo, st.icon, Ui.dp(c, 64));
            String g = st.live ? Epg.nowLine(st.id) : null;
            ((TextView) v[3]).setText(g == null ? "" : g);
            v[3].setVisibility(g == null ? View.GONE : View.VISIBLE);
            return row;
        }
    }
}
