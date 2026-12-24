# Voxel Dock FX & Live GPU Wallpaper (GNOME Shell 48–50)

![Vista previa en GNOME Shell 50 (Wayland)](./assets/preview.png)

Extensión nativa para **GNOME Shell 48 / 49 / 50 (Wayland)** que combina un **motor procedural de fondo animado e interactivo en GPU (GLSL en tiempo real)** con **desintegración física en micro-voxels** y acabado de **cápsula de cristal esmerilado** para la barra flotante.

Diseñada con arquitectura cero-CPU sobre `Clutter`, `Cogl` y `St`, sin procesos externos de decodificación de video ni permisos de administrador (`sudo`).

---

## Características Principales

### 1. Fondo Animado e Interactivo en GPU (`liveWallpaper.js`)
* **Renderizado GLSL nativo a resolución completa y alta tasa de refresco (60/120 Hz):**
  * **Topografía Cuántica + Pulsos Ópticos y Voxels 3D:** Cintas armónicas vectoriales con paquetes de luz viajando por las curvas, auroras orgánicas FBM y 3 planos de profundidad de micro-voxels flotantes.
  * **Horizonte Arquitectónico en Perspectiva:** Grilla vectorial 3D con pulsos de telemetría hacia el horizonte.
  * **Aurora de Seda Ejecutiva:** Modo minimalista de alto enfoque con cortinas suaves de luz oscura.
* **Física interactiva en tiempo real:**
  * **Paralaje 3D fluido** al desplazar el puntero del ratón.
  * **Campo magnético bajo el cursor** que revela la micro-grilla de ingeniería, deflecta suavemente las ondas cercanas e ilumina los voxels próximos.
  * **Ondas de choque sincronizadas:** Al salir el cursor de cualquier ícono de la barra flotante (o al hacer clic sobre el escritorio vacío), un doble anillo expansivo coloreado recorre y deforma las ondas del fondo.
* **Refracción en vivo y arquitectura *Battery-Smart* (v3):**
  * Corre directamente en `_backgroundGroup` del compositor, por lo que *Blur my Shell* desenfoca el movimiento en tiempo real bajo la barra superior y el dock flotante sin afectar los iconos del escritorio ni el menú contextual.
  * **Auto-apagado en batería (`UPower`, `0 W` en descarga):** Al desconectar el cargador, destruye automáticamente las superficies y *framebuffers* GLSL de la GPU (mostrando el fondo 4K oscuro a juego sin consumo continuo y conservando al 100% la barra de cristal y los voxels de íconos) y los restaura al instante al volver a conectar corriente.
  * **Pausa detrás de ventanas maximizadas o pantalla completa (`0%` GPU):** Detiene el bucle de renderizado cuando una ventana maximizada o mosaico (>86% del área) cubre el escritorio activo.
  * **Aislamiento de pantalla principal y FPS adaptativos (`30 → 20 FPS`):** Por defecto anima solo el monitor principal (evitando carga de codificación CPU en monitores externos USB/DisplayLink) y reduce la tasa a `20 FPS` tras 4 segundos sin mover el ratón.

### 2. Barra Flotante con Desintegración Voxel (`extension.js` + `iconPalette.js`)
* **Elevación magnética (`1.18x`)** con curva elástica `EASE_OUT_BACK` al posar el cursor sobre un ícono.
* **Desintegración cuantizada en micro-voxels** al retirar el cursor: retícula de cubos digitales con borde especular de `1px`, rotación, ascenso y evaporación `EASE_OUT_EXPO`.
* **Paleta adaptativa real (`GdkPixbuf`):** Extrae y cachea en memoria los colores vibrantes reales del ícono de cada aplicación, combinándolos con acentos *Quantum Cyan* (`#38bdf8`).
* **Acabado Cápsula de Cristal (`stylesheet.css`):** Borde especular de `1px`, radio de `26px`, elevación flotante sobre el borde del monitor y *tooltips* oscuros translúcidos.

### 3. Panel de Preferencias GTK4 / Libadwaita (`prefs.js`)
* Dos pestañas dedicadas (**Fondo Animado GPU** y **Barra Flotante y Voxels**) para ajustar estilo visual, velocidad, intensidad luminosa, densidad de voxels, radio de dispersión y paletas de color **en vivo sin reiniciar la sesión**.

---

## Estructura del Proyecto

```text
Wallpaper-animated/
├── assets/
│   └── preview.png                    # Captura real en GNOME Shell 50.1 (Wayland)
├── voxel-dock-fx@wallpaper-animated/  # Código fuente ESM de la extensión GNOME 48-50
│   ├── extension.js                   # Ciclo de vida, física de voxels y enlace con el dock
│   ├── liveWallpaper.js               # Motor GLSL en GPU (Shell.GLSLEffect / Clutter.ShaderEffect)
│   ├── iconPalette.js                 # Extractor adaptativo de paleta RGB por ícono
│   ├── prefs.js                       # Ventana de ajustes en GTK4 / Libadwaita
│   ├── stylesheet.css                 # Estilos de cápsula de cristal esmerilado
│   ├── metadata.json                  # Manifiesto oficial de la extensión
│   └── schemas/                       # Esquema GSettings XML
├── wallpapers/
│   ├── generate_wallpaper.py          # Generador vectorial pycairo + ffmpeg (PNG 4K / MP4)
│   └── quantum-graphite-4k.png        # Fondo 4K estático a juego para Overview y pantalla de bloqueo
└── install.sh                         # Script de compilación, empaquetado e instalación local
```

---

## Requisitos e Instalación

* **Entorno:** GNOME Shell `48`, `49` o `50` (Wayland / X11) con `glib-compile-schemas`, `python3` y `gnome-extensions`.
* **Stack complementario recomendado:** *Ubuntu Dock* / *Dash to Dock*, *Blur my Shell* (desenfoque dinámico activado), *Open Bar* (modo *Floating*) e iconos *Tela Circle Blue Dark*.

### Instalación en espacio de usuario (sin `sudo`)

```bash
git clone https://github.com/bambinounos/Wallpaper-animated.git
cd Wallpaper-animated
bash ./install.sh
```

En sesiones **Wayland**, cierra sesión y vuelve a entrar una vez para que GNOME Shell registre la extensión, y actívala (si aún no está habilitada) con:

```bash
gnome-extensions enable voxel-dock-fx@wallpaper-animated
```

### Abrir panel de configuración en vivo

```bash
gnome-extensions prefs voxel-dock-fx@wallpaper-animated
```

---

## Licencia

Distribuido bajo la licencia **GNU General Public License v3.0 (GPL-3.0-or-later)**, compatible con los estándares oficiales del ecosistema de extensiones de GNOME Shell. Consulta el archivo [LICENSE](./LICENSE) para más detalles.
