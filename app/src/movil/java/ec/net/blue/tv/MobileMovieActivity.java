package ec.net.blue.tv;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

import ec.net.blue.tv.XtreamClient.MovieInfo;
import ec.net.blue.tv.XtreamClient.Stream;

/** Ficha de una pelicula en el celular: caratula, datos, "Reproducir" y sinopsis. */
public class MobileMovieActivity extends Activity {

    static Stream movie;

    private ImageView poster;
    private TextView title;
    private TextView meta;
    private TextView plot;
    private TextView credits;
    private ProgressBar progress;
    private boolean destroyed;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Session.load(this);
        if (movie == null || !Session.isLoggedIn()) {
            finish();
            return;
        }
        MobileUi.darkBars(this);
        buildUi();
        load();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        destroyed = true;
    }

    private void buildUi() {
        Context c = this;
        LinearLayout root = new LinearLayout(c);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Ui.BG);

        LinearLayout top = new LinearLayout(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(Ui.dp(c, 4), 0, Ui.dp(c, 4), 0);
        ImageView back = MobileUi.iconButton(c, R.drawable.ic_back, 48, 12);
        back.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                finish();
            }
        });
        top.addView(back);
        root.addView(top, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 56)));

        ScrollView sv = new ScrollView(c);
        root.addView(sv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        LinearLayout col = new LinearLayout(c);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(Ui.dp(c, 20), 0, Ui.dp(c, 20), Ui.dp(c, 24));
        sv.addView(col);

        // caratula + titulo y datos al lado
        LinearLayout head = new LinearLayout(c);
        head.setOrientation(LinearLayout.HORIZONTAL);
        col.addView(head);
        int pw = getResources().getDisplayMetrics().widthPixels * 2 / 5;
        FrameLayout posterBox = new FrameLayout(c);
        poster = new ImageView(c);
        poster.setScaleType(ImageView.ScaleType.CENTER_CROP);
        poster.setBackground(Ui.rect(c, Ui.PANEL, 10, 0, 0));
        poster.setClipToOutline(true);
        posterBox.addView(poster, new FrameLayout.LayoutParams(pw, pw * 3 / 2));
        head.addView(posterBox);
        ImageLoader.load(poster, movie.icon, pw);

        LinearLayout info = new LinearLayout(c);
        info.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams il = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        il.leftMargin = Ui.dp(c, 16);
        head.addView(info, il);
        title = MobileUi.text(c, 21, Ui.TEXT);
        title.setText(movie.name);
        info.addView(title);
        meta = MobileUi.text(c, 14, Ui.ACCENT_LIGHT);
        LinearLayout.LayoutParams ml = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ml.topMargin = Ui.dp(c, 8);
        info.addView(meta, ml);
        progress = new ProgressBar(c);
        LinearLayout.LayoutParams pl = new LinearLayout.LayoutParams(Ui.dp(c, 28), Ui.dp(c, 28));
        pl.topMargin = Ui.dp(c, 12);
        info.addView(progress, pl);

        TextView playBtn = MobileUi.button(c, "▶  Reproducir", true);
        playBtn.setTextSize(17);
        playBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                play();
            }
        });
        LinearLayout.LayoutParams bl = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 52));
        bl.topMargin = Ui.dp(c, 20);
        col.addView(playBtn, bl);

        plot = MobileUi.text(c, 15, 0xFFDDE6EE);
        plot.setLineSpacing(0, 1.2f);
        LinearLayout.LayoutParams tl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tl.topMargin = Ui.dp(c, 20);
        col.addView(plot, tl);
        credits = MobileUi.text(c, 13, Ui.MUTED);
        LinearLayout.LayoutParams cl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cl.topMargin = Ui.dp(c, 14);
        col.addView(credits, cl);

        Ui.fitSystemBars(root);
        setContentView(root);
    }

    /** La informacion es opcional: si no llega, igual se puede reproducir. */
    private void load() {
        new Thread(new Runnable() {
            @Override
            public void run() {
                MovieInfo r = null;
                try {
                    r = XtreamClient.vodInfo(Session.base, Session.user, Session.pass, movie.id);
                } catch (XtreamClient.ApiException e) {
                    android.util.Log.w(Config.TAG, "pelicula: " + e.getMessage());
                }
                final MovieInfo fr = r;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (destroyed) {
                            return;
                        }
                        progress.setVisibility(View.GONE);
                        show(fr);
                    }
                });
            }
        }).start();
    }

    private void show(MovieInfo m) {
        if (m == null) {
            return;
        }
        if (m.name.length() > 0) {
            title.setText(m.name);
        }
        if (m.cover.length() > 0 && !m.cover.equals(movie.icon)) {
            ImageLoader.load(poster, m.cover, 440);
        }
        if (m.ext.length() > 0) {
            movie.ext = m.ext;
        }
        StringBuilder sb = new StringBuilder();
        add(sb, m.year);
        add(sb, m.genre);
        add(sb, m.duration);
        String rating = m.rating.length() > 0 ? m.rating : movie.rating;
        if (rating.length() > 0 && !rating.equals("0")) {
            add(sb, "★ " + rating);
        }
        meta.setText(sb.toString());
        plot.setText(m.plot);
        StringBuilder cr = new StringBuilder();
        if (m.director.length() > 0) {
            cr.append("Dirección: ").append(m.director);
        }
        if (m.cast.length() > 0) {
            cr.append(cr.length() > 0 ? "\n" : "").append("Reparto: ").append(m.cast);
        }
        credits.setText(cr.toString());
    }

    private static void add(StringBuilder sb, String v) {
        if (v.length() > 0) {
            sb.append(sb.length() > 0 ? "\n" : "").append(v);
        }
    }

    private void play() {
        List<Stream> q = new ArrayList<Stream>();
        q.add(movie);
        MobilePlayerActivity.queue = q;
        MobilePlayerActivity.index = 0;
        MobilePlayerActivity.queueCategory = "";
        startActivity(new Intent(this, MobilePlayerActivity.class));
    }
}
