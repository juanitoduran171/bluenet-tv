package ec.net.blue.tv;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputType;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.AbsListView;
import android.widget.AdapterView;
import android.widget.BaseAdapter;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.GridView;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import ec.net.blue.tv.XtreamClient.Category;
import ec.net.blue.tv.XtreamClient.Stream;

/**
 * Pantalla principal del celular: pestanas abajo (TV en vivo / Peliculas / Series / Cuenta),
 * categorias deslizables arriba, y la lista de canales o la cuadricula de caratulas en el medio.
 */
public class MobileHomeActivity extends Activity {

    private static final Category ALL = new Category("*", "Todos");
    private static final int TAB_ACCOUNT = -1;

    private int kind = XtreamClient.TYPE_LIVE;
    private int tab = XtreamClient.TYPE_LIVE;

    private final List<Category> cats = new ArrayList<Category>();
    private int loadedCat = -1;
    private List<Stream> loaded = new ArrayList<Stream>();
    private final List<Stream> shown = new ArrayList<Stream>();
    private final HashMap<String, List<Category>> catCache = new HashMap<String, List<Category>>();
    private final HashMap<String, List<Stream>> streamCache = new HashMap<String, List<Stream>>();
    private int token;
    private boolean lockSeen;

    private final ExecutorService net = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());

    // vistas
    private TextView sectionTitle;
    private ImageView searchBtn;
    private EditText search;
    private HorizontalScrollView chipScroll;
    private LinearLayout chipRow;
    private FrameLayout content;
    private ListView chanList;
    private GridView vodGrid;
    private ProgressBar progress;
    private LinearLayout message;
    private TextView messageText;
    private TextView messageBtn;
    private ScrollView accountPage;
    private TextView accountNet;
    private final List<View> tabViews = new ArrayList<View>();
    private ChanAdapter chanAdapter;
    private VodAdapter vodAdapter;
    private int cols = 3;

    private final Runnable netTick = new Runnable() {
        @Override
        public void run() {
            refreshAccountNet();
            ui.postDelayed(this, 5000);
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Session.load(this);
        if (!Session.isLoggedIn()) {
            goLogin(true);
            return;
        }
        MobileUi.darkBars(this);
        MobileUi.routeBack(this);
        buildUi();
        lockSeen = Parental.unlocked;
        selectTab(XtreamClient.TYPE_LIVE);
        if (b == null && getIntent().getBooleanExtra("resume", false) && Session.lastChanId.length() > 0) {
            resumeLastChannel();
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        // Si la app paso a segundo plano, el control parental se volvio a bloquear.
        if (chipRow != null && lockSeen != Parental.unlocked) {
            onParentalChanged();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (swButton != null) {
            paintSoftwareButton(swButton);
        }
        ui.removeCallbacks(netTick);
        ui.post(netTick);
        Epg.addListener(epgListener);
        ui.removeCallbacks(epgTick);
        ui.postDelayed(epgTick, 60000);
        epgListener.onEpg(); // al volver del reproductor, programas al dia
    }

    @Override
    protected void onPause() {
        super.onPause();
        ui.removeCallbacks(netTick);
        ui.removeCallbacks(epgTick);
        Epg.removeListener(epgListener);
    }

    /** Llega la guia de canales a la vista, o cambia el programa en curso: se repinta la lista. */
    private final Epg.Listener epgListener = new Epg.Listener() {
        @Override
        public void onEpg() {
            if (chanAdapter != null) {
                chanAdapter.notifyDataSetChanged();
            }
        }
    };
    private final Runnable epgTick = new Runnable() {
        @Override
        public void run() {
            epgListener.onEpg();
            ui.postDelayed(this, 60000);
        }
    };

    @Override
    protected void onDestroy() {
        super.onDestroy();
        net.shutdownNow();
    }

    // ------------------------------------------------------------------ interfaz

    private void buildUi() {
        final Context c = this;
        LinearLayout root = new LinearLayout(c);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Ui.BG);

        // ---- barra de arriba: logo, titulo de la seccion y lupa
        LinearLayout top = new LinearLayout(c);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(Ui.dp(c, 12), 0, Ui.dp(c, 4), 0);
        root.addView(top, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 56)));

        ImageView logo = new ImageView(c);
        Bitmap bmp = Ui.asset(c, "logo.png");
        if (bmp != null) {
            logo.setImageBitmap(bmp);
        }
        logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        top.addView(logo, new LinearLayout.LayoutParams(Ui.dp(c, 40), Ui.dp(c, 40)));

        sectionTitle = MobileUi.text(c, 20, Ui.TEXT);
        sectionTitle.setSingleLine(true);
        LinearLayout.LayoutParams stl = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        stl.leftMargin = Ui.dp(c, 12);
        top.addView(sectionTitle, stl);

        search = Ui.field(c, "Buscar…", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS,
                EditorInfo.IME_ACTION_SEARCH);
        search.setTextSize(16);
        search.setVisibility(View.GONE);
        LinearLayout.LayoutParams sl = new LinearLayout.LayoutParams(0, Ui.dp(c, 42), 1f);
        sl.leftMargin = Ui.dp(c, 12);
        top.addView(search, sl);
        search.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int a, int b, int d) {
            }

            @Override
            public void onTextChanged(CharSequence s, int a, int b, int d) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                if (loadedCat >= 0) {
                    applyFilter();
                }
            }
        });
        search.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override
            public boolean onEditorAction(TextView v, int actionId, android.view.KeyEvent e) {
                hideKeyboard();
                return true;
            }
        });

        searchBtn = MobileUi.iconButton(c, R.drawable.ic_search, 48, 12);
        searchBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                toggleSearch();
            }
        });
        top.addView(searchBtn);

        // ---- categorias (fila deslizable)
        chipScroll = new HorizontalScrollView(c);
        chipScroll.setHorizontalScrollBarEnabled(false);
        chipScroll.setPadding(Ui.dp(c, 12), Ui.dp(c, 4), Ui.dp(c, 4), Ui.dp(c, 8));
        chipScroll.setClipToPadding(false);
        chipRow = new LinearLayout(c);
        chipRow.setOrientation(LinearLayout.HORIZONTAL);
        chipScroll.addView(chipRow);
        root.addView(chipScroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // ---- contenido
        content = new FrameLayout(c);
        root.addView(content, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        chanAdapter = new ChanAdapter();
        chanList = new ListView(c);
        chanList.setDivider(null);
        chanList.setSelector(Ui.transparent());
        chanList.setClipToPadding(false);
        chanList.setPadding(0, 0, 0, Ui.dp(c, 8));
        chanList.setAdapter(chanAdapter);
        chanList.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            @Override
            public void onItemClick(AdapterView<?> p, View v, int pos, long id) {
                open(pos);
            }
        });
        content.addView(chanList, matchParent());

        // cuadricula de caratulas: columnas segun el ancho (3 en un celular normal)
        int widthDp = (int) (getResources().getDisplayMetrics().widthPixels / getResources().getDisplayMetrics().density);
        cols = Math.max(3, widthDp / 130);
        vodAdapter = new VodAdapter();
        vodGrid = new GridView(c);
        vodGrid.setNumColumns(cols);
        vodGrid.setStretchMode(GridView.STRETCH_COLUMN_WIDTH);
        vodGrid.setHorizontalSpacing(Ui.dp(c, 8));
        vodGrid.setVerticalSpacing(Ui.dp(c, 12));
        vodGrid.setPadding(Ui.dp(c, 12), 0, Ui.dp(c, 12), Ui.dp(c, 12));
        vodGrid.setClipToPadding(false);
        vodGrid.setSelector(Ui.transparent());
        vodGrid.setAdapter(vodAdapter);
        vodGrid.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            @Override
            public void onItemClick(AdapterView<?> p, View v, int pos, long id) {
                open(pos);
            }
        });
        content.addView(vodGrid, matchParent());

        progress = new ProgressBar(c);
        content.addView(progress, new FrameLayout.LayoutParams(Ui.dp(c, 48), Ui.dp(c, 48), Gravity.CENTER));

        message = new LinearLayout(c);
        message.setOrientation(LinearLayout.VERTICAL);
        message.setGravity(Gravity.CENTER);
        message.setPadding(Ui.dp(c, 32), 0, Ui.dp(c, 32), 0);
        messageText = MobileUi.text(c, 16, Ui.MUTED);
        messageText.setGravity(Gravity.CENTER);
        message.addView(messageText);
        messageBtn = MobileUi.button(c, "Reintentar", true);
        LinearLayout.LayoutParams mbl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        mbl.topMargin = Ui.dp(c, 16);
        message.addView(messageBtn, mbl);
        content.addView(message, matchParent());

        accountPage = buildAccountPage();
        content.addView(accountPage, matchParent());

        // ---- pestanas de abajo
        LinearLayout tabs = new LinearLayout(c);
        tabs.setOrientation(LinearLayout.HORIZONTAL);
        tabs.setBackgroundColor(Ui.PANEL);
        root.addView(tabs, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 64)));
        addTab(tabs, R.drawable.ic_live, "TV en vivo", XtreamClient.TYPE_LIVE);
        addTab(tabs, R.drawable.ic_movie, "Películas", XtreamClient.TYPE_VOD);
        addTab(tabs, R.drawable.ic_series, "Series", XtreamClient.TYPE_SERIES);
        addTab(tabs, R.drawable.ic_person, "Cuenta", TAB_ACCOUNT);

        Ui.fitSystemBars(root);
        setContentView(root);
    }

    private static FrameLayout.LayoutParams matchParent() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private void addTab(LinearLayout tabs, int icon, String label, final int id) {
        Context c = this;
        LinearLayout t = new LinearLayout(c);
        t.setOrientation(LinearLayout.VERTICAL);
        t.setGravity(Gravity.CENTER);
        t.setBackground(MobileUi.ripple(c, 0, 0));
        t.setClickable(true);
        t.setTag(id);
        ImageView iv = new ImageView(c);
        iv.setImageResource(icon);
        t.addView(iv, new LinearLayout.LayoutParams(Ui.dp(c, 24), Ui.dp(c, 24)));
        TextView tv = MobileUi.text(c, 12, Ui.MUTED);
        tv.setText(label);
        LinearLayout.LayoutParams ll = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ll.topMargin = Ui.dp(c, 2);
        t.addView(tv, ll);
        t.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                selectTab(id);
            }
        });
        tabs.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f));
        tabViews.add(t);
    }

    private void paintTabs() {
        for (View v : tabViews) {
            boolean on = ((Integer) v.getTag()) == tab;
            LinearLayout t = (LinearLayout) v;
            int color = on ? Ui.ACCENT_LIGHT : Ui.MUTED;
            ((ImageView) t.getChildAt(0)).setImageTintList(ColorStateList.valueOf(color));
            ((TextView) t.getChildAt(1)).setTextColor(color);
        }
    }

    private void selectTab(int id) {
        if (id == tab && loadedCat >= 0 && id != TAB_ACCOUNT) {
            // tocar otra vez la pestana: vuelve arriba de la lista
            chanList.setSelection(0);
            vodGrid.setSelection(0);
            return;
        }
        tab = id;
        paintTabs();
        closeSearch();
        if (id == TAB_ACCOUNT) {
            sectionTitle.setText("Cuenta");
            searchBtn.setVisibility(View.GONE);
            chipScroll.setVisibility(View.GONE);
            chanList.setVisibility(View.GONE);
            vodGrid.setVisibility(View.GONE);
            progress.setVisibility(View.GONE);
            message.setVisibility(View.GONE);
            accountPage.setVisibility(View.VISIBLE);
            refreshAccountNet();
            return;
        }
        accountPage.setVisibility(View.GONE);
        searchBtn.setVisibility(View.VISIBLE);
        chipScroll.setVisibility(View.VISIBLE);
        kind = id;
        sectionTitle.setText(kind == XtreamClient.TYPE_LIVE ? "TV en vivo"
                : kind == XtreamClient.TYPE_VOD ? "Películas" : "Series");
        loadCategories();
    }

    // ------------------------------------------------------------------ busqueda

    private void toggleSearch() {
        if (search.getVisibility() == View.VISIBLE) {
            closeSearch();
            return;
        }
        sectionTitle.setVisibility(View.GONE);
        search.setVisibility(View.VISIBLE);
        searchBtn.setImageResource(R.drawable.ic_close);
        search.requestFocus();
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) {
            imm.showSoftInput(search, InputMethodManager.SHOW_IMPLICIT);
        }
    }

    private void closeSearch() {
        if (search == null || search.getVisibility() != View.VISIBLE) {
            return;
        }
        hideKeyboard();
        search.setText("");
        search.setVisibility(View.GONE);
        sectionTitle.setVisibility(View.VISIBLE);
        searchBtn.setImageResource(R.drawable.ic_search);
    }

    private void hideKeyboard() {
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null && search != null) {
            imm.hideSoftInputFromWindow(search.getWindowToken(), 0);
        }
    }

    // ------------------------------------------------------------------ carga de datos

    private String kindKey() {
        return kind == XtreamClient.TYPE_LIVE ? "L" : kind == XtreamClient.TYPE_SERIES ? "S" : "V";
    }

    private void showBusy() {
        progress.setVisibility(View.VISIBLE);
        message.setVisibility(View.GONE);
        chanList.setVisibility(View.GONE);
        vodGrid.setVisibility(View.GONE);
    }

    private void showMessage(String text, String button, final Runnable action) {
        progress.setVisibility(View.GONE);
        chanList.setVisibility(View.GONE);
        vodGrid.setVisibility(View.GONE);
        message.setVisibility(View.VISIBLE);
        messageText.setText(text);
        if (action == null) {
            messageBtn.setVisibility(View.GONE);
        } else {
            messageBtn.setVisibility(View.VISIBLE);
            messageBtn.setText(button);
            messageBtn.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    action.run();
                }
            });
        }
    }

    private void loadCategories() {
        final int kindNow = kind;
        final String key = kindKey();
        List<Category> cached = catCache.get(key);
        final int my = ++token;
        if (cached != null) {
            applyCategories(cached);
            return;
        }
        chipRow.removeAllViews();
        showBusy();
        net.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    final List<Category> res = XtreamClient.categories(Session.base, Session.user, Session.pass, kindNow);
                    ui.post(new Runnable() {
                        @Override
                        public void run() {
                            if (my != token || isFinishing()) {
                                return;
                            }
                            catCache.put(key, res);
                            applyCategories(res);
                        }
                    });
                } catch (final XtreamClient.ApiException e) {
                    ui.post(new Runnable() {
                        @Override
                        public void run() {
                            if (my != token || isFinishing()) {
                                return;
                            }
                            android.util.Log.w(Config.TAG, "catalogo: " + e.getMessage());
                            showMessage(noContentText(), "Reintentar", new Runnable() {
                                @Override
                                public void run() {
                                    loadCategories();
                                }
                            });
                        }
                    });
                }
            }
        });
    }

    private String noContentText() {
        return NetInfo.isConnected(this) ? "No se pudo cargar el contenido."
                : "Tu celular no está conectado a internet. Revisa el Wi-Fi o los datos móviles.";
    }

    private void applyCategories(List<Category> list) {
        cats.clear();
        cats.add(ALL);
        cats.addAll(list);
        loadedCat = -1;
        chipRow.removeAllViews();
        for (int i = 0; i < cats.size(); i++) {
            final int idx = i;
            TextView chip = MobileUi.chip(this, chipLabel(i));
            chip.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (idx != loadedCat) {
                        loadStreams(idx);
                    }
                }
            });
            chipRow.addView(chip);
        }
        chipScroll.scrollTo(0, 0);
        loadStreams(0);
    }

    private String chipLabel(int i) {
        Category c = cats.get(i);
        return Parental.isAdult(c.name) ? (Parental.unlocked ? "🔓 " : "🔒 ") + c.name : c.name;
    }

    private void paintChips() {
        for (int i = 0; i < chipRow.getChildCount() && i < cats.size(); i++) {
            TextView chip = (TextView) chipRow.getChildAt(i);
            chip.setText(chipLabel(i));
            MobileUi.setChipSelected(this, chip, i == loadedCat);
        }
        // que la categoria elegida quede a la vista
        if (loadedCat >= 0 && loadedCat < chipRow.getChildCount()) {
            final View chip = chipRow.getChildAt(loadedCat);
            chipScroll.post(new Runnable() {
                @Override
                public void run() {
                    int x = chip.getLeft() - Ui.dp(MobileHomeActivity.this, 24);
                    chipScroll.smoothScrollTo(Math.max(0, x), 0);
                }
            });
        }
    }

    private boolean isLocked(int idx) {
        return idx >= 0 && idx < cats.size() && !Parental.unlocked && Parental.isAdult(cats.get(idx).name);
    }

    private void loadStreams(final int idx) {
        if (idx < 0 || idx >= cats.size()) {
            return;
        }
        loadedCat = idx;
        lockSeen = Parental.unlocked;
        paintChips();
        Category cat = cats.get(idx);
        if (isLocked(idx)) {
            ++token; // descarta cargas en curso
            loaded = new ArrayList<Stream>();
            shown.clear();
            showMessage("Categoría protegida con control parental.", "Ingresar contraseña", new Runnable() {
                @Override
                public void run() {
                    Parental.requestAccess(MobileHomeActivity.this, new Runnable() {
                        @Override
                        public void run() {
                            lockSeen = Parental.unlocked;
                            loadStreams(idx);
                        }
                    });
                }
            });
            return;
        }
        final int kindNow = kind;
        final String catId = ALL.id.equals(cat.id) ? null : cat.id;
        final String key = kindKey() + cat.id;
        List<Stream> cached = streamCache.get(key);
        // La lista "Todos" ya trae todo el catalogo: cada categoria sale de ahi al instante.
        List<Stream> all = streamCache.get(kindKey() + ALL.id);
        if (cached == null && all != null && catId != null) {
            List<Stream> sub = new ArrayList<Stream>();
            for (Stream s : all) {
                if (cat.id.equals(s.categoryId)) {
                    sub.add(s);
                }
            }
            if (!sub.isEmpty()) {
                streamCache.put(key, sub);
                cached = sub;
            }
        }
        final int my = ++token;
        if (cached != null) {
            showStreams(cached);
            return;
        }
        showBusy();
        net.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    final List<Stream> res = XtreamClient.streams(Session.base, Session.user, Session.pass, kindNow, catId);
                    ui.post(new Runnable() {
                        @Override
                        public void run() {
                            if (my != token || isFinishing()) {
                                return;
                            }
                            streamCache.put(key, res);
                            showStreams(res);
                        }
                    });
                } catch (final XtreamClient.ApiException e) {
                    ui.post(new Runnable() {
                        @Override
                        public void run() {
                            if (my != token || isFinishing()) {
                                return;
                            }
                            android.util.Log.w(Config.TAG, "catalogo: " + e.getMessage());
                            showMessage(noContentText(), "Reintentar", new Runnable() {
                                @Override
                                public void run() {
                                    loadStreams(idx);
                                }
                            });
                        }
                    });
                }
            }
        });
    }

    private void showStreams(List<Stream> list) {
        loaded = list;
        applyFilter();
    }

    private void applyFilter() {
        String q = search.getVisibility() == View.VISIBLE ? search.getText().toString().trim().toLowerCase() : "";
        HashSet<String> hidden = new HashSet<String>();
        if (!Parental.unlocked) {
            for (Category c : cats) {
                if (Parental.isAdult(c.name)) {
                    hidden.add(c.id);
                }
            }
        }
        shown.clear();
        for (Stream s : loaded) {
            if (hidden.contains(s.categoryId)) {
                continue; // protegido por control parental
            }
            if (q.length() == 0 || s.name.toLowerCase().contains(q)) {
                shown.add(s);
            }
        }
        progress.setVisibility(View.GONE);
        if (shown.isEmpty()) {
            showMessage(q.length() == 0 ? "No hay contenido en esta categoría."
                    : "Sin resultados para \"" + q + "\".", null, null);
            return;
        }
        message.setVisibility(View.GONE);
        if (kind == XtreamClient.TYPE_LIVE) {
            vodGrid.setVisibility(View.GONE);
            chanList.setVisibility(View.VISIBLE);
            chanAdapter.notifyDataSetChanged();
            chanList.setSelection(0);
        } else {
            chanList.setVisibility(View.GONE);
            vodGrid.setVisibility(View.VISIBLE);
            vodAdapter.notifyDataSetChanged();
            vodGrid.setSelection(0);
        }
    }

    private void open(int position) {
        if (position < 0 || position >= shown.size()) {
            return;
        }
        hideKeyboard();
        Stream chosen = shown.get(position);
        if (chosen.type == XtreamClient.TYPE_SERIES) {
            MobileSeriesActivity.series = chosen;
            startActivity(new Intent(this, MobileSeriesActivity.class));
            return;
        }
        if (chosen.type == XtreamClient.TYPE_VOD) {
            MobileMovieActivity.movie = chosen;
            startActivity(new Intent(this, MobileMovieActivity.class));
            return;
        }
        MobilePlayerActivity.queue = new ArrayList<Stream>(shown);
        MobilePlayerActivity.index = position;
        MobilePlayerActivity.queueCategory = (loadedCat >= 0 && loadedCat < cats.size()) ? cats.get(loadedCat).id : "*";
        startActivity(new Intent(this, MobilePlayerActivity.class));
    }

    /** Al abrir la app: vuelve al ultimo canal en vivo (salvo que sea de una categoria protegida). */
    private void resumeLastChannel() {
        final String id = Session.lastChanId;
        final String cat = Session.lastChanCat;
        net.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    List<Category> lc = XtreamClient.categories(Session.base, Session.user, Session.pass,
                            XtreamClient.TYPE_LIVE);
                    HashSet<String> adult = new HashSet<String>();
                    for (Category c : lc) {
                        if (Parental.isAdult(c.name)) {
                            adult.add(c.id);
                        }
                    }
                    if (adult.contains(cat)) {
                        return;
                    }
                    List<Stream> all = XtreamClient.streams(Session.base, Session.user, Session.pass,
                            XtreamClient.TYPE_LIVE, "*".equals(cat) ? null : cat);
                    final List<Stream> q = new ArrayList<Stream>();
                    int found = -1;
                    for (Stream st : all) {
                        if (!Parental.unlocked && adult.contains(st.categoryId)) {
                            continue;
                        }
                        if (st.id.equals(id)) {
                            found = q.size();
                        }
                        q.add(st);
                    }
                    if (found < 0) {
                        return; // el canal ya no existe
                    }
                    final int idx = found;
                    ui.post(new Runnable() {
                        @Override
                        public void run() {
                            if (isFinishing()) {
                                return;
                            }
                            MobilePlayerActivity.queue = q;
                            MobilePlayerActivity.index = idx;
                            MobilePlayerActivity.queueCategory = cat;
                            startActivity(new Intent(MobileHomeActivity.this, MobilePlayerActivity.class));
                        }
                    });
                } catch (XtreamClient.ApiException e) {
                    android.util.Log.w(Config.TAG, "retomar canal: " + e.getMessage());
                }
            }
        });
    }

    // ------------------------------------------------------------------ cuenta

    private ScrollView buildAccountPage() {
        final Context c = this;
        ScrollView sv = new ScrollView(c);
        sv.setVisibility(View.GONE);
        LinearLayout col = new LinearLayout(c);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(Ui.dp(c, 20), Ui.dp(c, 12), Ui.dp(c, 20), Ui.dp(c, 20));
        sv.addView(col);

        TextView user = MobileUi.text(c, 22, Ui.TEXT);
        user.setText(Session.user);
        col.addView(user);
        TextView sub = MobileUi.text(c, 14, Ui.MUTED);
        sub.setText("Usuario de BLUEnet TV");
        col.addView(sub);

        TextView info = MobileUi.button(c, "Información de la cuenta", false);
        info.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                Account.show(MobileHomeActivity.this, new Runnable() {
                    @Override
                    public void run() {
                        onParentalChanged();
                    }
                });
            }
        });
        col.addView(info, wideLp(c, 24));

        TextView parental = MobileUi.button(c, "Control parental", false);
        parental.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                Parental.showMenu(MobileHomeActivity.this, new Runnable() {
                    @Override
                    public void run() {
                        onParentalChanged();
                    }
                });
            }
        });
        col.addView(parental, wideLp(c, 12));

        // decodificacion de video por software (canales MPEG-2 y otros que el celular no soporta)
        final TextView sw = MobileUi.button(c, "", false);
        swButton = sw;
        paintSoftwareButton(sw);
        sw.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                SoftwareDecoding.set(MobileHomeActivity.this, !SoftwareDecoding.enabled(MobileHomeActivity.this));
                paintSoftwareButton(sw);
            }
        });
        col.addView(sw, wideLp(c, 12));
        TextView swHelp = MobileUi.text(c, 13, Ui.MUTED);
        swHelp.setText("Actívala si algún canal se escucha pero no muestra imagen. Usa más batería en esos canales.");
        LinearLayout.LayoutParams shl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        shl.topMargin = Ui.dp(c, 6);
        shl.leftMargin = Ui.dp(c, 4);
        col.addView(swHelp, shl);

        TextView logout = MobileUi.button(c, "Cerrar sesión", false);
        logout.setTextColor(Ui.ERROR);
        logout.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                new android.app.AlertDialog.Builder(MobileHomeActivity.this,
                        android.app.AlertDialog.THEME_DEVICE_DEFAULT_DARK)
                        .setMessage("¿Cerrar sesión en este celular?")
                        .setPositiveButton("Cerrar sesión", new android.content.DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(android.content.DialogInterface d, int w) {
                                Session.logout(MobileHomeActivity.this);
                                goLogin(true);
                            }
                        })
                        .setNegativeButton("Cancelar", null)
                        .show();
            }
        });
        col.addView(logout, wideLp(c, 12));

        // red y version, para soporte (el cliente manda captura)
        accountNet = MobileUi.text(c, 13, Ui.MUTED);
        LinearLayout.LayoutParams nl = wideLp(c, 28);
        nl.height = ViewGroup.LayoutParams.WRAP_CONTENT;
        col.addView(accountNet, nl);
        return sv;
    }

    /** Boton del ajuste en Cuenta: se repinta al volver (el reproductor puede haberlo activado). */
    private TextView swButton;

    private void paintSoftwareButton(TextView b) {
        boolean on = SoftwareDecoding.enabled(this);
        b.setText("Decodificación por software: " + (on ? "Activada" : "Desactivada"));
        b.setTextColor(on ? Ui.ACCENT_LIGHT : Ui.TEXT);
    }

    private static LinearLayout.LayoutParams wideLp(Context c, int topDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 52));
        lp.topMargin = Ui.dp(c, topDp);
        return lp;
    }

    private void refreshAccountNet() {
        if (accountNet != null && accountPage.getVisibility() == View.VISIBLE) {
            accountNet.setText(NetInfo.describe(this) + "\nCuenta: " + Session.user + "   ·   BLUEnet TV Móvil "
                    + LoginActivity.appVersion(this));
        }
    }

    /** Se bloqueo/desbloqueo el control parental: refresca candados y la categoria abierta. */
    private void onParentalChanged() {
        lockSeen = Parental.unlocked;
        if (tab != TAB_ACCOUNT && loadedCat >= 0 && loadedCat < cats.size()) {
            loadStreams(loadedCat);
        } else {
            paintChips();
        }
    }

    private void goLogin(boolean noAuto) {
        Intent i = new Intent(this, LoginActivity.class);
        i.putExtra("noauto", noAuto);
        startActivity(i);
        finish();
    }

    @Override
    public void onBackPressed() {
        if (search != null && search.getVisibility() == View.VISIBLE) {
            closeSearch();
            if (loadedCat >= 0) {
                applyFilter();
            }
            return;
        }
        if (tab != XtreamClient.TYPE_LIVE) {
            selectTab(XtreamClient.TYPE_LIVE); // ATRAS desde otra pestana vuelve a TV en vivo
            return;
        }
        finish();
    }

    // ------------------------------------------------------------------ adaptadores

    private final class ChanAdapter extends BaseAdapter {
        @Override
        public int getCount() {
            return shown.size();
        }

        @Override
        public Object getItem(int i) {
            return shown.get(i);
        }

        @Override
        public long getItemId(int i) {
            return i;
        }

        @Override
        public View getView(int i, View convert, ViewGroup parent) {
            Context c = MobileHomeActivity.this;
            LinearLayout row;
            if (convert == null) {
                row = new LinearLayout(c);
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(Ui.dp(c, 12), Ui.dp(c, 6), Ui.dp(c, 12), Ui.dp(c, 6));
                row.setLayoutParams(new AbsListView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(c, 68)));
                row.setBackground(MobileUi.ripple(c, 0, 0));
                ImageView logo = new ImageView(c);
                logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
                logo.setBackground(Ui.rect(c, Ui.LOGO_BG, 8, 0, 0));
                int p = Ui.dp(c, 4);
                logo.setPadding(p, p, p, p);
                row.addView(logo, new LinearLayout.LayoutParams(Ui.dp(c, 72), Ui.dp(c, 54)));
                LinearLayout texts = new LinearLayout(c);
                texts.setOrientation(LinearLayout.VERTICAL);
                TextView name = MobileUi.text(c, 16, Ui.TEXT);
                name.setSingleLine(true);
                name.setEllipsize(TextUtils.TruncateAt.END);
                texts.addView(name);
                // guia (EPG): solo el programa actual (por espacio); el siguiente se ve al abrir el canal
                TextView guide = MobileUi.text(c, 13, Ui.MUTED);
                guide.setSingleLine(true);
                guide.setEllipsize(TextUtils.TruncateAt.END);
                guide.setVisibility(View.GONE);
                texts.addView(guide);
                LinearLayout.LayoutParams nl = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
                nl.leftMargin = Ui.dp(c, 14);
                row.addView(texts, nl);
                row.setTag(new View[]{logo, name, guide});
            } else {
                row = (LinearLayout) convert;
            }
            View[] v = (View[]) row.getTag();
            Stream st = shown.get(i);
            ((TextView) v[1]).setText(st.name);
            String g = Epg.nowLine(st.id);
            ((TextView) v[2]).setText(g == null ? "" : g);
            v[2].setVisibility(g == null ? View.GONE : View.VISIBLE);
            ImageLoader.load((ImageView) v[0], st.icon, Ui.dp(c, 72));
            return row;
        }
    }

    private final class VodAdapter extends BaseAdapter {
        @Override
        public int getCount() {
            return shown.size();
        }

        @Override
        public Object getItem(int i) {
            return shown.get(i);
        }

        @Override
        public long getItemId(int i) {
            return i;
        }

        @Override
        public View getView(int i, View convert, ViewGroup parent) {
            Context c = MobileHomeActivity.this;
            LinearLayout card;
            int colW = (parent.getWidth() - parent.getPaddingLeft() - parent.getPaddingRight()
                    - Ui.dp(c, 8) * (cols - 1)) / cols;
            if (colW <= 0) {
                colW = Ui.dp(c, 110);
            }
            int posterH = colW * 3 / 2;
            if (convert == null) {
                card = new LinearLayout(c);
                card.setOrientation(LinearLayout.VERTICAL);
                card.setBackground(MobileUi.ripple(c, 0, 8));
                ImageView poster = new ImageView(c);
                poster.setScaleType(ImageView.ScaleType.CENTER_CROP);
                poster.setBackground(Ui.rect(c, Ui.PANEL, 8, 0, 0));
                poster.setClipToOutline(true);
                card.addView(poster, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, posterH));
                TextView name = MobileUi.text(c, 13, Ui.TEXT);
                name.setMaxLines(2);
                name.setEllipsize(TextUtils.TruncateAt.END);
                LinearLayout.LayoutParams nl = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                nl.topMargin = Ui.dp(c, 6);
                card.addView(name, nl);
                card.setTag(new View[]{poster, name});
            } else {
                card = (LinearLayout) convert;
            }
            View[] v = (View[]) card.getTag();
            ImageView poster = (ImageView) v[0];
            ViewGroup.LayoutParams plp = poster.getLayoutParams();
            if (plp.height != posterH) {
                plp.height = posterH;
                poster.setLayoutParams(plp);
            }
            Stream st = shown.get(i);
            ((TextView) v[1]).setText(st.name);
            ImageLoader.load(poster, st.icon, colW);
            return card;
        }
    }
}
