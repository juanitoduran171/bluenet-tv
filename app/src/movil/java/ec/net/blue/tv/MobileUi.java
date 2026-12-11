package ec.net.blue.tv;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Piezas de interfaz tactil para la version movil (complementa a {@link Ui}). */
final class MobileUi {
    private MobileUi() {
    }

    /**
     * En Android 13+ (targetSdk 36) el sistema ya no llama a onBackPressed: registramos el gesto
     * ATRAS para que siga pasando por onBackPressed de la actividad.
     */
    static void routeBack(final Activity a) {
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            a.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    new android.window.OnBackInvokedCallback() {
                        @Override
                        public void onBackInvoked() {
                            a.onBackPressed();
                        }
                    });
        }
    }

    /** Barras del sistema del color del fondo (la app es oscura). */
    static void darkBars(Activity a) {
        Window w = a.getWindow();
        w.setStatusBarColor(Ui.BG);
        w.setNavigationBarColor(Ui.BG);
    }

    /** Fondo con efecto al tocar. */
    static Drawable ripple(Context c, int fill, float radiusDp) {
        Drawable content = fill == 0 ? null : Ui.rect(c, fill, radiusDp, 0, 0);
        Drawable mask = Ui.rect(c, 0xFFFFFFFF, radiusDp, 0, 0);
        return new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), content, mask);
    }

    /** Boton redondo con un icono (atras, lupa, pantalla completa...). */
    static ImageView iconButton(Context c, int icon, int sizeDp, int padDp) {
        ImageView v = new ImageView(c);
        v.setImageResource(icon);
        v.setImageTintList(ColorStateList.valueOf(Ui.TEXT));
        int p = Ui.dp(c, padDp);
        v.setPadding(p, p, p, p);
        v.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), null,
                Ui.rect(c, 0xFFFFFFFF, sizeDp / 2f, 0, 0)));
        v.setClickable(true);
        v.setLayoutParams(new LinearLayout.LayoutParams(Ui.dp(c, sizeDp), Ui.dp(c, sizeDp)));
        return v;
    }

    /** Boton de texto grande (Reproducir, Reintentar, Cerrar sesion...). */
    static TextView button(Context c, String text, boolean primary) {
        TextView b = new TextView(c);
        b.setText(text);
        b.setTextColor(Ui.TEXT);
        b.setTextSize(16);
        b.setGravity(Gravity.CENTER);
        b.setPadding(Ui.dp(c, 20), 0, Ui.dp(c, 20), 0);
        b.setMinHeight(Ui.dp(c, 48));
        b.setBackground(ripple(c, primary ? Ui.ACCENT : Ui.PANEL, 24));
        b.setClickable(true);
        return b;
    }

    /** Etiqueta de categoria (fila deslizable de arriba). */
    static TextView chip(Context c, String text) {
        TextView t = new TextView(c);
        t.setText(text);
        t.setTextSize(14);
        t.setSingleLine(true);
        t.setGravity(Gravity.CENTER);
        t.setPadding(Ui.dp(c, 14), 0, Ui.dp(c, 14), 0);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, Ui.dp(c, 36));
        lp.rightMargin = Ui.dp(c, 8);
        t.setLayoutParams(lp);
        t.setClickable(true);
        setChipSelected(c, t, false);
        return t;
    }

    static void setChipSelected(Context c, TextView chip, boolean selected) {
        chip.setTextColor(selected ? Ui.TEXT : 0xFFCFDCE6);
        chip.setBackground(ripple(c, selected ? Ui.ACCENT : Ui.PANEL, 18));
    }

    static TextView text(Context c, float sizeSp, int color) {
        TextView t = new TextView(c);
        t.setTextSize(sizeSp);
        t.setTextColor(color);
        return t;
    }

    static View divider(Context c) {
        View v = new View(c);
        v.setBackgroundColor(0x22FFFFFF);
        v.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1));
        return v;
    }

    /** Pantalla completa sin barras (video en horizontal) o con barras normales. */
    @SuppressWarnings("deprecation")
    static void immersive(Activity a, boolean on) {
        View d = a.getWindow().getDecorView();
        if (on) {
            d.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        } else {
            d.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
        if (Build.VERSION.SDK_INT >= 28) {
            android.view.WindowManager.LayoutParams lp = a.getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = on
                    ? android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    : android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
            a.getWindow().setAttributes(lp);
        }
    }
}
