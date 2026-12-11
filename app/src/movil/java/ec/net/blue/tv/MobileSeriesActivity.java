package ec.net.blue.tv;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AbsListView;
import android.widget.AdapterView;
import android.widget.BaseAdapter;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

import ec.net.blue.tv.XtreamClient.Episode;
import ec.net.blue.tv.XtreamClient.Season;
import ec.net.blue.tv.XtreamClient.SeriesInfo;
import ec.net.blue.tv.XtreamClient.Stream;

/** Serie en el celular: caratula y sinopsis, temporadas (fila deslizable) y lista de episodios. */
public class MobileSeriesActivity extends Activity {

    static Stream series;

    private SeriesInfo info;
    private int season;
    private final List<Episode> episodes = new ArrayList<Episode>();
    private ImageView cover;
    private TextView title;
    private TextView meta;
    private TextView plot;
    private LinearLayout seasonRow;
    private HorizontalScrollView seasonScroll;
    private ListView list;
    private EpisodeAdapter adapter;
    private ProgressBar progress;
    private TextView message;
    private boolean destroyed;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Session.load(this);
        if (series == null || !Session.isLoggedIn()) {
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
        title = MobileUi.text(c, 19, Ui.TEXT);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setText(series.name);
        LinearLayout.LayoutParams ttl = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        ttl.leftMargin = Ui.dp(c, 4);
        top.addView(title, ttl);
        root.addView(top, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 56)));

        // cabecera: caratula pequena + datos + sinopsis (3 lineas)
        LinearLayout head = new LinearLayout(c);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setPadding(Ui.dp(c, 16), 0, Ui.dp(c, 16), Ui.dp(c, 10));
        root.addView(head);
        cover = new ImageView(c);
        cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cover.setBackground(Ui.rect(c, Ui.PANEL, 8, 0, 0));
        cover.setClipToOutline(true);
        head.addView(cover, new LinearLayout.LayoutParams(Ui.dp(c, 96), Ui.dp(c, 144)));
        ImageLoader.load(cover, series.icon, Ui.dp(c, 96));
        LinearLayout hc = new LinearLayout(c);
        hc.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams hcl = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        hcl.leftMargin = Ui.dp(c, 14);
        head.addView(hc, hcl);
        meta = MobileUi.text(c, 13, Ui.ACCENT_LIGHT);
        hc.addView(meta);
        plot = MobileUi.text(c, 14, 0xFFDDE6EE);
        plot.setMaxLines(6);
        plot.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams pl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pl.topMargin = Ui.dp(c, 6);
        hc.addView(plot, pl);

        seasonScroll = new HorizontalScrollView(c);
        seasonScroll.setHorizontalScrollBarEnabled(false);
        seasonScroll.setPadding(Ui.dp(c, 16), 0, Ui.dp(c, 8), Ui.dp(c, 8));
        seasonScroll.setClipToPadding(false);
        seasonRow = new LinearLayout(c);
        seasonScroll.addView(seasonRow);
        root.addView(seasonScroll);
        root.addView(MobileUi.divider(c));

        android.widget.FrameLayout box = new android.widget.FrameLayout(c);
        root.addView(box, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        adapter = new EpisodeAdapter();
        list = new ListView(c);
        list.setDivider(null);
        list.setSelector(Ui.transparent());
        list.setAdapter(adapter);
        list.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            @Override
            public void onItemClick(AdapterView<?> p, View v, int pos, long id) {
                play(pos);
            }
        });
        box.addView(list);
        progress = new ProgressBar(c);
        box.addView(progress, new android.widget.FrameLayout.LayoutParams(Ui.dp(c, 44), Ui.dp(c, 44), Gravity.CENTER));
        message = MobileUi.text(c, 15, Ui.MUTED);
        message.setGravity(Gravity.CENTER);
        message.setVisibility(View.GONE);
        box.addView(message, new android.widget.FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        Ui.fitSystemBars(root);
        setContentView(root);
    }

    private void load() {
        new Thread(new Runnable() {
            @Override
            public void run() {
                SeriesInfo r = null;
                try {
                    r = XtreamClient.seriesInfo(Session.base, Session.user, Session.pass, series.id);
                } catch (XtreamClient.ApiException e) {
                    android.util.Log.w(Config.TAG, "serie: " + e.getMessage());
                }
                final SeriesInfo fr = r;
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

    private void show(SeriesInfo s) {
        if (s == null || s.seasons.isEmpty()) {
            message.setText(s == null ? "No se pudo cargar la serie." : "Esta serie todavía no tiene episodios.");
            message.setVisibility(View.VISIBLE);
            return;
        }
        info = s;
        if (s.name.length() > 0) {
            title.setText(s.name);
        }
        if (s.cover.length() > 0 && !s.cover.equals(series.icon)) {
            ImageLoader.load(cover, s.cover, Ui.dp(this, 96));
        }
        StringBuilder sb = new StringBuilder();
        if (s.year.length() > 0) {
            sb.append(s.year);
        }
        if (s.genre.length() > 0) {
            sb.append(sb.length() > 0 ? "  ·  " : "").append(s.genre);
        }
        meta.setText(sb.toString());
        plot.setText(s.plot);
        seasonRow.removeAllViews();
        for (int i = 0; i < s.seasons.size(); i++) {
            final int idx = i;
            TextView chip = MobileUi.chip(this, s.seasons.get(i).name);
            chip.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    selectSeason(idx);
                }
            });
            seasonRow.addView(chip);
        }
        selectSeason(0);
    }

    private void selectSeason(int idx) {
        season = idx;
        for (int i = 0; i < seasonRow.getChildCount(); i++) {
            MobileUi.setChipSelected(this, (TextView) seasonRow.getChildAt(i), i == idx);
        }
        Season s = info.seasons.get(idx);
        episodes.clear();
        episodes.addAll(s.episodes);
        adapter.notifyDataSetChanged();
        list.setSelection(0);
    }

    private static String episodeLabel(Episode e) {
        String t = e.title;
        return "E" + e.number + (t.length() > 0 ? "  ·  " + t : "");
    }

    private void play(int position) {
        if (position < 0 || position >= episodes.size()) {
            return;
        }
        List<Stream> queue = new ArrayList<Stream>();
        for (Episode e : episodes) {
            Stream st = new Stream();
            st.type = XtreamClient.TYPE_EPISODE;
            st.live = false;
            st.id = e.id;
            st.ext = e.ext;
            st.icon = e.image;
            st.name = "T" + e.season + " · " + episodeLabel(e);
            queue.add(st);
        }
        MobilePlayerActivity.queue = queue;
        MobilePlayerActivity.index = position;
        MobilePlayerActivity.queueCategory = "";
        startActivity(new Intent(this, MobilePlayerActivity.class));
    }

    private final class EpisodeAdapter extends BaseAdapter {
        @Override
        public int getCount() {
            return episodes.size();
        }

        @Override
        public Object getItem(int i) {
            return episodes.get(i);
        }

        @Override
        public long getItemId(int i) {
            return i;
        }

        @Override
        public View getView(int i, View convert, ViewGroup parent) {
            Context c = MobileSeriesActivity.this;
            LinearLayout row;
            if (convert == null) {
                row = new LinearLayout(c);
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(Ui.dp(c, 16), Ui.dp(c, 8), Ui.dp(c, 16), Ui.dp(c, 8));
                row.setLayoutParams(new AbsListView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 84)));
                row.setBackground(MobileUi.ripple(c, 0, 0));
                ImageView img = new ImageView(c);
                img.setScaleType(ImageView.ScaleType.CENTER_CROP);
                img.setBackground(Ui.rect(c, Ui.PANEL, 6, 0, 0));
                img.setClipToOutline(true);
                row.addView(img, new LinearLayout.LayoutParams(Ui.dp(c, 112), Ui.dp(c, 63)));
                LinearLayout txt = new LinearLayout(c);
                txt.setOrientation(LinearLayout.VERTICAL);
                LinearLayout.LayoutParams tl = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
                tl.leftMargin = Ui.dp(c, 12);
                row.addView(txt, tl);
                TextView name = MobileUi.text(c, 15, Ui.TEXT);
                name.setMaxLines(2);
                name.setEllipsize(TextUtils.TruncateAt.END);
                txt.addView(name);
                TextView dur = MobileUi.text(c, 12, Ui.MUTED);
                txt.addView(dur);
                row.setTag(new View[]{img, name, dur});
            } else {
                row = (LinearLayout) convert;
            }
            View[] v = (View[]) row.getTag();
            Episode e = episodes.get(i);
            ImageView img = (ImageView) v[0];
            ImageLoader.load(img, e.image.length() > 0 ? e.image : series.icon, Ui.dp(c, 112));
            ((TextView) v[1]).setText(episodeLabel(e));
            ((TextView) v[2]).setText(e.duration);
            return row;
        }
    }
}
