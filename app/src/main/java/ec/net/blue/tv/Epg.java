package ec.net.blue.tv;

import android.os.Handler;
import android.os.Looper;

import ec.net.blue.tv.XtreamClient.Program;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.LinkedBlockingDeque;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Guia de programacion (EPG) de los canales en vivo, cargada en segundo plano y solo para los canales
 * que se ven en pantalla (get_short_epg por canal): no hace falta pantalla de carga ni descargar la guia
 * completa (XMLTV), que en un TV Box puede pesar decenas de MB.
 *
 * Las listas piden {@link #now}/{@link #next}; si el canal aun no esta en memoria se encola su descarga y,
 * al llegar, se avisa a los oyentes (que repintan la lista). Los pedidos mas recientes van primero: al
 * desplazarse rapido por la lista se cargan antes las filas que quedan a la vista.
 */
final class Epg {
    /** Se vuelve a pedir la guia de un canal cada tanto (y antes, si su ultimo programa conocido termino). */
    private static final long REFRESH_MS = 30 * 60 * 1000L;
    /** Canal sin guia (o error de red): se reintenta mas tarde, sin insistir en cada repintado. */
    private static final long EMPTY_RETRY_MS = 10 * 60 * 1000L;
    private static final int LIMIT = 4;

    interface Listener {
        void onEpg();
    }

    private static final class Entry {
        List<Program> programs = Collections.emptyList();
        long fetchedAt;
    }

    private static final Map<String, Entry> CACHE = new HashMap<String, Entry>();
    private static final Set<String> PENDING = new HashSet<String>();
    private static final List<Listener> LISTENERS = new ArrayList<Listener>();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    /** Cola LIFO: lo ultimo que se mostro se carga primero. */
    private static final ThreadPoolExecutor POOL = new ThreadPoolExecutor(3, 3, 30, TimeUnit.SECONDS,
            new LinkedBlockingDeque<Runnable>() {
                @Override
                public boolean offer(Runnable r) {
                    return offerFirst(r);
                }
            });

    static {
        POOL.allowCoreThreadTimeOut(true);
    }

    private Epg() {
    }

    static void addListener(Listener l) {
        if (!LISTENERS.contains(l)) {
            LISTENERS.add(l);
        }
    }

    static void removeListener(Listener l) {
        LISTENERS.remove(l);
    }

    /** Programa que se emite ahora en el canal, o null (sin guia o aun cargando). Pide la guia si falta. */
    static Program now(String streamId) {
        List<Program> l = programs(streamId);
        long t = System.currentTimeMillis();
        for (Program p : l) {
            if (p.start <= t && t < p.end) {
                return p;
            }
        }
        return null;
    }

    /** Programa siguiente al actual, o null. */
    static Program next(String streamId) {
        List<Program> l = programs(streamId);
        long t = System.currentTimeMillis();
        for (Program p : l) {
            if (p.start > t) {
                return p;
            }
        }
        return null;
    }

    /** Avance del programa (0..1). */
    static float progress(Program p) {
        long t = System.currentTimeMillis();
        if (p.end <= p.start) {
            return 0f;
        }
        return Math.max(0f, Math.min(1f, (t - p.start) / (float) (p.end - p.start)));
    }

    /** Al cerrar sesion o cambiar de cuenta. */
    static void clear() {
        synchronized (CACHE) {
            CACHE.clear();
        }
    }

    private static List<Program> programs(String streamId) {
        if (streamId == null || streamId.length() == 0) {
            return Collections.emptyList();
        }
        Entry e;
        synchronized (CACHE) {
            e = CACHE.get(streamId);
        }
        long t = System.currentTimeMillis();
        if (e == null || stale(e, t)) {
            request(streamId);
        }
        return e == null ? Collections.<Program>emptyList() : e.programs;
    }

    private static boolean stale(Entry e, long t) {
        if (e.programs.isEmpty()) {
            return t - e.fetchedAt > EMPTY_RETRY_MS;
        }
        if (t - e.fetchedAt > REFRESH_MS) {
            return true;
        }
        // quedan pocos programas por delante: pedimos los siguientes
        Program last = e.programs.get(e.programs.size() - 1);
        return t >= last.start;
    }

    private static void request(final String streamId) {
        synchronized (PENDING) {
            if (!PENDING.add(streamId)) {
                return;
            }
        }
        final String base = Session.base;
        final String user = Session.user;
        final String pass = Session.pass;
        if (base == null || user == null) {
            synchronized (PENDING) {
                PENDING.remove(streamId);
            }
            return;
        }
        POOL.execute(new Runnable() {
            @Override
            public void run() {
                Entry e = new Entry();
                try {
                    e.programs = XtreamClient.shortEpg(base, user, pass, streamId, LIMIT);
                } catch (Exception ex) {
                    // sin guia por ahora (red o panel): se reintenta en EMPTY_RETRY_MS
                }
                e.fetchedAt = System.currentTimeMillis();
                synchronized (CACHE) {
                    CACHE.put(streamId, e);
                }
                synchronized (PENDING) {
                    PENDING.remove(streamId);
                }
                if (!e.programs.isEmpty()) {
                    notifyListeners();
                }
            }
        });
    }

    /** Varios canales llegan casi juntos: se repinta una sola vez. */
    private static final Runnable NOTIFY = new Runnable() {
        @Override
        public void run() {
            for (Listener l : new ArrayList<Listener>(LISTENERS)) {
                l.onEpg();
            }
        }
    };

    private static void notifyListeners() {
        MAIN.removeCallbacks(NOTIFY);
        MAIN.postDelayed(NOTIFY, 250);
    }

    /** "20:00 – 21:30" en la hora del equipo. */
    static String hours(Program p) {
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("HH:mm", java.util.Locale.US);
        return f.format(new java.util.Date(p.start)) + " – " + f.format(new java.util.Date(p.end));
    }

    static String startTime(Program p) {
        return new java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(new java.util.Date(p.start));
    }
}
