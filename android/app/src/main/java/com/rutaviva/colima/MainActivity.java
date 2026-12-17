package com.rutaviva.colima;

import android.content.ComponentCallbacks2;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Debe registrarse ANTES de super.onCreate() para que el puente
        // exponga RutaVivaNative (abrir Ajustes de la app / del GPS).
        registerPlugin(RutaVivaNativePlugin.class);
        super.onCreate(savedInstanceState);
    }

    /**
     * Requisito de memoria de Google Play (Product Requirements, feb-2027):
     * mantener bajo el P90 de memoria anónima (RSS+swap) y de bitmaps cuando
     * la app NO está en primer plano.
     *
     * BridgeActivity ya pausa el WebView al perder visibilidad (los bitmaps no
     * se renderizan ocultos); aquí ADEMÁS soltamos su caché RAM cuando
     * Android pide memoria de vuelta. clearCache(false) toca solo la RAM:
     * los tiles del mapa siguen en la caché de disco y se recargan sin
     * gastar datos.
     */
    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN
                && getBridge() != null
                && getBridge().getWebView() != null) {
            getBridge().getWebView().clearCache(false);
        }
    }
}
