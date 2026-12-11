package ec.net.blue.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Ventana "Cuenta": datos de la suscripcion y, abajo, el acceso al control parental. */
final class Account {
    private Account() {
    }

    private static void paintSoftware(Activity a, TextView b) {
        boolean on = SoftwareDecoding.enabled(a);
        b.setText("Decodificación por software: " + (on ? "Activada" : "Desactivada"));
    }

    static void show(final Activity a, final Runnable onParentalChanged) {
        LinearLayout box = new LinearLayout(a);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = Ui.dp(a, 24);
        box.setPadding(pad, Ui.dp(a, 12), pad, Ui.dp(a, 4));

        TextView head = new TextView(a);
        head.setText("Información");
        head.setTextSize(18);
        head.setTextColor(Ui.ACCENT_LIGHT);
        head.setPadding(0, 0, 0, Ui.dp(a, 8));
        box.addView(head);

        final TextView user = row(a, box, "Usuario:");
        final TextView status = row(a, box, "Estado:");
        final TextView exp = row(a, box, "Expiración:");
        final TextView created = row(a, box, "Creado en:");
        final TextView active = row(a, box, "Conexiones actuales:");
        final TextView max = row(a, box, "Conexiones máximas:");

        if (!Flavor.MOBILE) {
            // En el celular este ajuste esta en la pestana Cuenta; en la TV va aqui (se maneja con el control).
            final TextView sw = Ui.button(a, "", false);
            sw.setTextSize(16);
            paintSoftware(a, sw);
            sw.setOnClickListener(new android.view.View.OnClickListener() {
                @Override
                public void onClick(android.view.View v) {
                    SoftwareDecoding.set(a, !SoftwareDecoding.enabled(a));
                    paintSoftware(a, sw);
                }
            });
            LinearLayout.LayoutParams sl = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            sl.topMargin = Ui.dp(a, 14);
            box.addView(sw, sl);
            TextView help = new TextView(a);
            help.setText("Actívala si algún canal se escucha pero no muestra imagen.");
            help.setTextSize(13);
            help.setTextColor(Ui.MUTED);
            help.setPadding(0, Ui.dp(a, 4), 0, 0);
            box.addView(help);
        }

        // Mientras llega la respuesta del panel se muestra lo que ya sabemos del inicio de sesion.
        user.setText(Session.user);
        status.setText("Cargando…");
        exp.setText(Session.expTs > 0 ? date(Session.expTs) : "…");
        created.setText("…");
        active.setText("…");
        max.setText(Session.maxConnections > 0 ? String.valueOf(Session.maxConnections) : "…");

        final AlertDialog d = new AlertDialog.Builder(a, AlertDialog.THEME_DEVICE_DEFAULT_DARK)
                .setTitle("Cuenta")
                .setView(box)
                .setPositiveButton("Control parental", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        Parental.showMenu(a, onParentalChanged);
                    }
                })
                .setNegativeButton("Cerrar", null)
                .create();
        d.show();

        new Thread(new Runnable() {
            @Override
            public void run() {
                XtreamClient.AccountInfo info = null;
                try {
                    info = XtreamClient.accountInfo(Session.base, Session.user, Session.pass);
                } catch (XtreamClient.ApiException ignored) {
                    // sin conexion: se queda con los datos del inicio de sesion
                }
                final XtreamClient.AccountInfo fi = info;
                a.runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (!d.isShowing()) {
                            return;
                        }
                        if (fi == null) {
                            status.setText("No se pudo consultar");
                            dash(exp);
                            dash(created);
                            dash(active);
                            dash(max);
                            return;
                        }
                        if (fi.username.length() > 0) {
                            user.setText(fi.username);
                        }
                        boolean on = fi.status.equalsIgnoreCase("Active");
                        status.setText((on ? "Activo" : "Inactivo") + (fi.trial ? " (prueba)" : ""));
                        status.setTextColor(on ? 0xFF7CDB8A : Ui.ERROR);
                        exp.setText(fi.expTs > 0 ? date(fi.expTs) : "Sin vencimiento");
                        created.setText(fi.createdTs > 0 ? date(fi.createdTs) : "—");
                        active.setText(fi.activeCons >= 0 ? String.valueOf(fi.activeCons) : "—");
                        max.setText(fi.maxConnections > 0 ? String.valueOf(fi.maxConnections) : "—");
                    }
                });
            }
        }).start();
    }

    private static void dash(TextView t) {
        if (t.getText().toString().equals("…")) {
            t.setText("—");
        }
    }

    private static TextView row(Activity a, LinearLayout box, String label) {
        LinearLayout r = new LinearLayout(a);
        r.setOrientation(LinearLayout.HORIZONTAL);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(0, Ui.dp(a, 3), 0, Ui.dp(a, 3));
        TextView l = new TextView(a);
        l.setText(label);
        l.setTextSize(16);
        l.setTextColor(Ui.MUTED);
        r.addView(l, new LinearLayout.LayoutParams(Ui.dp(a, 190), ViewGroup.LayoutParams.WRAP_CONTENT));
        TextView v = new TextView(a);
        v.setTextSize(16);
        v.setTextColor(Ui.TEXT);
        r.addView(v, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        box.addView(r);
        return v;
    }

    static String date(long epochSec) {
        return new SimpleDateFormat("dd/MM/yyyy", new Locale("es", "EC")).format(new Date(epochSec * 1000L));
    }
}
