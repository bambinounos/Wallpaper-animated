import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class VoxelDockFxPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(620, 720);

        // =====================================================================
        // PAGE 1: Live GPU GLSL Animated & Battery-Smart Wallpaper
        // =====================================================================
        const wallpaperPage = new Adw.PreferencesPage({
            title: 'Fondo Animado GPU',
            icon_name: 'preferences-desktop-wallpaper-symbolic',
        });
        window.add(wallpaperPage);

        const wpMainGroup = new Adw.PreferencesGroup({
            title: 'Motor GLSL en Tiempo Real',
            description: 'Renderizado procedural nativo en GPU con refracción en vivo bajo el cristal de las barras.',
        });
        wallpaperPage.add(wpMainGroup);

        wpMainGroup.add(this._createSwitchRow(
            settings,
            'live-wallpaper-enabled',
            'Activar Fondo Animado por GPU',
            'Renderiza ondas, auroras y micro-voxels en tiempo real sobre el escritorio'
        ));

        const wpPresets = [
            {id: 'quantum-topography', label: 'Topografía Cuántica + Pulsos Ópticos y Voxels 3D'},
            {id: 'cyber-horizon', label: 'Horizonte Arquitectónico en Perspectiva + Voxels'},
            {id: 'silk-aurora', label: 'Aurora de Seda Ejecutiva Minimalista'},
        ];
        const wpPresetModel = Gtk.StringList.new(wpPresets.map(p => p.label));
        const wpPresetRow = new Adw.ComboRow({
            title: 'Estilo Visual del Fondo',
            subtitle: 'Cambia al instante sin reiniciar la sesión',
            model: wpPresetModel,
        });
        const curPreset = settings.get_string('wallpaper-preset');
        wpPresetRow.set_selected(Math.max(0, wpPresets.findIndex(p => p.id === curPreset)));
        wpPresetRow.connect('notify::selected', () => {
            const picked = wpPresets[wpPresetRow.get_selected()];
            if (picked)
                settings.set_string('wallpaper-preset', picked.id);
        });
        wpMainGroup.add(wpPresetRow);

        wpMainGroup.add(this._createDoubleSpinRow(
            settings,
            'wallpaper-speed',
            'Velocidad de Movimiento',
            'Multiplicador de flujo para ondas, pulsos y deriva de voxels (1.00 = estándar)',
            0.20, 3.00, 0.10, 2
        ));

        wpMainGroup.add(this._createDoubleSpinRow(
            settings,
            'wallpaper-intensity',
            'Intensidad Luminosa',
            'Brillo de las líneas topográficas, auroras y destellos (1.10 = estándar)',
            0.30, 2.00, 0.10, 2
        ));

        wpMainGroup.add(this._createSwitchRow(
            settings,
            'wallpaper-interactive',
            'Efectos Interactivos con Cursor y Barra Flotante',
            'Paralaje 3D, iluminación magnética bajo el cursor y ondas expansivas sincronizadas'
        ));

        const wpPowerGroup = new Adw.PreferencesGroup({
            title: 'Ahorro Inteligente de Batería (Battery-Smart)',
            description: 'Elimina el consumo energético en batería, detrás de ventanas abiertas y en monitores externos.',
        });
        wallpaperPage.add(wpPowerGroup);

        wpPowerGroup.add(this._createSwitchRow(
            settings,
            'wallpaper-pause-on-battery',
            'Auto-Apagar en Batería (0 W de descarga)',
            'Libera el shader de GPU al desconectar el cargador, conservando el fondo 4K oscuro y los voxels del dock'
        ));

        wpPowerGroup.add(this._createSwitchRow(
            settings,
            'wallpaper-pause-maximized',
            'Pausar detrás de Ventanas Maximizadas',
            'Detiene los ciclos de GPU cuando una ventana maximizada cubre el escritorio activo'
        ));

        wpPowerGroup.add(this._createSwitchRow(
            settings,
            'wallpaper-primary-only',
            'Animar Solo la Pantalla Principal',
            'Evita carga extra en monitores externos HDMI o adaptadores USB (DisplayLink / msdisp)'
        ));

        wpPowerGroup.add(this._createSpinRow(
            settings,
            'wallpaper-fps',
            'Límite de Fotogramas (FPS)',
            'Frecuencia máxima en corriente (baja sola a 20 FPS tras 4 s sin mover el ratón)',
            15, 120, 5
        ));

        wpPowerGroup.add(this._createSwitchRow(
            settings,
            'wallpaper-smart-pause',
            'Pausar en Pantalla Completa',
            'Detiene el shader al ver videos o aplicaciones en modo pantalla completa'
        ));

        // =====================================================================
        // PAGE 2: Floating Glass Capsule & Dock Icon Voxel Physics
        // =====================================================================
        const dockPage = new Adw.PreferencesPage({
            title: 'Barra Flotante y Voxels',
            icon_name: 'applications-graphics-symbolic',
        });
        window.add(dockPage);

        const physicsGroup = new Adw.PreferencesGroup({
            title: 'Física de Desintegración Voxel',
            description: 'Controla el comportamiento de los micro-cubos digitales cuando el cursor abandona un ícono (0 W en reposo).',
        });
        dockPage.add(physicsGroup);

        physicsGroup.add(this._createSpinRow(
            settings,
            'voxel-count',
            'Densidad de Voxels',
            'Cantidad de cubos generados por ícono (recomendado: 18–26)',
            8, 48, 2
        ));

        physicsGroup.add(this._createSpinRow(
            settings,
            'duration-ms',
            'Duración de Evaporación (ms)',
            'Tiempo total hasta que la nube de voxels desaparece',
            180, 1200, 20
        ));

        physicsGroup.add(this._createSpinRow(
            settings,
            'spread-radius',
            'Radio de Dispersión (px)',
            'Alcance radial de los fragmentos alrededor del ícono',
            20, 140, 4
        ));

        physicsGroup.add(this._createSpinRow(
            settings,
            'upward-drift',
            'Elevación Digital (px)',
            'Impulso vertical ascendente al evaporarse los fragmentos',
            0, 120, 4
        ));

        physicsGroup.add(this._createSpinRow(
            settings,
            'cooldown-ms',
            'Enfriamiento por Ícono (ms)',
            'Evita saturación al recorrer toda la barra rápidamente',
            30, 600, 10
        ));

        const colorModes = [
            {id: 'adaptive', label: 'Adaptativo (Colores reales del ícono + Cian)'},
            {id: 'cyan', label: 'Cian Cuántico Puro (#38bdf8)'},
            {id: 'aurora', label: 'Aurora Workstation (Cian + Índigo + Violeta)'},
        ];
        const stringList = Gtk.StringList.new(colorModes.map(m => m.label));
        const colorRow = new Adw.ComboRow({
            title: 'Paleta de Color de Voxels',
            subtitle: 'Define cómo se colorean los cubos al desintegrarse',
            model: stringList,
        });
        const currentMode = settings.get_string('color-mode');
        const initialIdx = Math.max(0, colorModes.findIndex(m => m.id === currentMode));
        colorRow.set_selected(initialIdx);
        colorRow.connect('notify::selected', () => {
            const picked = colorModes[colorRow.get_selected()];
            if (picked)
                settings.set_string('color-mode', picked.id);
        });
        physicsGroup.add(colorRow);

        const capsuleGroup = new Adw.PreferencesGroup({
            title: 'Barra Flotante y Cápsula de Cristal',
            description: 'Opciones de interacción magnética y acabado visual del dock.',
        });
        dockPage.add(capsuleGroup);

        capsuleGroup.add(this._createSwitchRow(
            settings,
            'hover-magnification',
            'Elevación Magnética al Entrar',
            'Escala elástica suave (1.18x) al posar el cursor sobre un ícono'
        ));

        capsuleGroup.add(this._createSwitchRow(
            settings,
            'glass-capsule-dock',
            'Acabado Cápsula de Cristal Esmerilado',
            'Aplica borde especular cian de 1px, elevación flotante y tooltips de cristal'
        ));

        capsuleGroup.add(this._createSwitchRow(
            settings,
            'top-bar-voxels',
            'Micro-Voxels en Barra Superior',
            'Extiende una versión sutil del efecto a los indicadores del panel superior'
        ));
    }

    _createSpinRow(settings, key, title, subtitle, min, max, step) {
        const adjustment = new Gtk.Adjustment({
            lower: min,
            upper: max,
            step_increment: step,
            page_increment: step * 2,
            value: settings.get_int(key),
        });
        const row = new Adw.SpinRow({
            title,
            subtitle,
            adjustment,
        });
        settings.bind(key, adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _createDoubleSpinRow(settings, key, title, subtitle, min, max, step, digits) {
        const adjustment = new Gtk.Adjustment({
            lower: min,
            upper: max,
            step_increment: step,
            page_increment: step * 2,
            value: settings.get_double(key),
        });
        const row = new Adw.SpinRow({
            title,
            subtitle,
            adjustment,
            digits,
        });
        settings.bind(key, adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _createSwitchRow(settings, key, title, subtitle) {
        const row = new Adw.SwitchRow({
            title,
            subtitle,
        });
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }
}
