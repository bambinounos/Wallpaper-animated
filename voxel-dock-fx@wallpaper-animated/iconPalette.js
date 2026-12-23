import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf';

const QUANTUM_CYAN_PALETTE = [
    [56, 189, 248],   // Quantum Cyan (#38bdf8)
    [14, 165, 233],   // Sapphire Sky (#0ea5e9)
    [165, 243, 252],  // Ice Specular (#a5f3fc)
    [129, 140, 248],  // Subtle Indigo (#818cf8)
];

const AURORA_PALETTE = [
    [56, 189, 248],   // Quantum Cyan
    [129, 140, 248],  // Electric Indigo
    [45, 212, 191],   // Cyber Teal
    [192, 132, 252],  // Soft Violet
];

const MAX_CACHE_ENTRIES = 256;

export class IconPaletteExtractor {
    constructor() {
        this._cache = new Map();
        this._interfaceSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.interface',
        });
        this._themeChangedId = this._interfaceSettings.connect(
            'changed::icon-theme',
            () => this._cache.clear()
        );
    }

    destroy() {
        if (this._themeChangedId && this._interfaceSettings) {
            this._interfaceSettings.disconnect(this._themeChangedId);
            this._themeChangedId = 0;
        }
        this._cache.clear();
        this._interfaceSettings = null;
    }

    getPaletteForIcon(stIcon, colorMode = 'adaptive') {
        if (colorMode === 'cyan')
            return QUANTUM_CYAN_PALETTE;
        if (colorMode === 'aurora')
            return AURORA_PALETTE;
        if (!stIcon)
            return QUANTUM_CYAN_PALETTE;

        const cacheKey = this._buildCacheKey(stIcon);
        if (!cacheKey)
            return QUANTUM_CYAN_PALETTE;

        if (this._cache.has(cacheKey))
            return this._cache.get(cacheKey);

        let palette = QUANTUM_CYAN_PALETTE;
        try {
            const filePath = this._resolveIconFilePath(stIcon);
            if (filePath) {
                const extracted = this._extractColorsFromFile(filePath);
                if (extracted.length > 0) {
                    // Blend real icon colors with Quantum Cyan & Ice Specular accents
                    // so every burst looks faithful to the app AND cohesive with the glass UI
                    palette = [
                        ...extracted,
                        [56, 189, 248],
                        [165, 243, 252],
                    ];
                }
            }
        } catch (_err) {
            palette = QUANTUM_CYAN_PALETTE;
        }

        if (this._cache.size >= MAX_CACHE_ENTRIES) {
            const oldestKey = this._cache.keys().next().value;
            this._cache.delete(oldestKey);
        }
        this._cache.set(cacheKey, palette);
        return palette;
    }

    _buildCacheKey(stIcon) {
        const iconName = stIcon.get_icon_name?.();
        if (iconName)
            return `name:${iconName}`;
        const gicon = stIcon.get_gicon?.();
        if (gicon)
            return `gicon:${gicon.to_string()}`;
        return null;
    }

    _resolveIconFilePath(stIcon) {
        const gicon = stIcon.get_gicon?.();
        if (gicon && gicon instanceof Gio.FileIcon) {
            const file = gicon.get_file();
            const path = file?.get_path();
            if (path && GLib.file_test(path, GLib.FileTest.IS_REGULAR))
                return path;
        }

        const candidateNames = [];
        const directName = stIcon.get_icon_name?.();
        if (directName)
            candidateNames.push(directName);

        if (gicon && gicon instanceof Gio.ThemedIcon) {
            for (const n of gicon.get_names()) {
                if (!candidateNames.includes(n))
                    candidateNames.push(n);
            }
        }

        if (candidateNames.length === 0)
            return null;

        const currentTheme = this._interfaceSettings?.get_string('icon-theme') || 'hicolor';
        const roots = [
            GLib.build_filenamev([GLib.get_user_data_dir(), 'icons']),
            GLib.build_filenamev([GLib.get_home_dir(), '.icons']),
            '/usr/share/icons',
        ];
        const themes = [currentTheme, 'Tela-circle-blue-dark', 'Tela-circle-blue', 'Yaru', 'Adwaita', 'hicolor'];
        const subdirs = [
            'scalable/apps',
            '64x64/apps',
            '48x48/apps',
            '128x128/apps',
            'apps/scalable',
            'apps/48',
            'apps/64',
            'scalable/places',
            '48x48/places',
        ];
        const exts = ['.svg', '.png'];

        for (const name of candidateNames) {
            if (name.startsWith('/') && GLib.file_test(name, GLib.FileTest.IS_REGULAR))
                return name;

            for (const root of roots) {
                for (const theme of themes) {
                    for (const sub of subdirs) {
                        for (const ext of exts) {
                            const candidate = GLib.build_filenamev([root, theme, sub, `${name}${ext}`]);
                            if (GLib.file_test(candidate, GLib.FileTest.IS_REGULAR))
                                return candidate;
                        }
                    }
                }
            }

            for (const ext of exts) {
                const pixmap = `/usr/share/pixmaps/${name}${ext}`;
                if (GLib.file_test(pixmap, GLib.FileTest.IS_REGULAR))
                    return pixmap;
            }
        }

        return null;
    }

    _extractColorsFromFile(filePath) {
        const pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_size(filePath, 20, 20);
        if (!pixbuf)
            return [];

        const width = pixbuf.get_width();
        const height = pixbuf.get_height();
        const rowstride = pixbuf.get_rowstride();
        const nChannels = pixbuf.get_n_channels();
        const hasAlpha = pixbuf.get_has_alpha();
        const pixels = pixbuf.get_pixels();

        // 12 hue buckets so we capture distinct primary + secondary icon colors
        const buckets = Array.from({length: 12}, () => ({
            score: 0,
            r: 0,
            g: 0,
            b: 0,
            count: 0,
        }));

        for (let y = 0; y < height; y++) {
            const rowOffset = y * rowstride;
            for (let x = 0; x < width; x++) {
                const idx = rowOffset + x * nChannels;
                const r = pixels[idx];
                const g = pixels[idx + 1];
                const b = pixels[idx + 2];
                const a = hasAlpha ? pixels[idx + 3] : 255;

                if (a < 96)
                    continue;

                const maxC = Math.max(r, g, b);
                const minC = Math.min(r, g, b);
                const delta = maxC - minC;

                if (maxC < 45)
                    continue;

                const sat = maxC === 0 ? 0 : delta / maxC;
                const val = maxC / 255;

                if (sat < 0.18)
                    continue;

                let hue = 0;
                if (delta > 0) {
                    if (maxC === r)
                        hue = ((g - b) / delta) % 6;
                    else if (maxC === g)
                        hue = (b - r) / delta + 2;
                    else
                        hue = (r - g) / delta + 4;
                    hue *= 60;
                    if (hue < 0)
                        hue += 360;
                }

                const bin = Math.min(11, Math.floor(hue / 30));
                const weight = (sat * 0.72 + val * 0.28) * (a / 255);
                const bucket = buckets[bin];
                bucket.score += weight;
                bucket.r += r * weight;
                bucket.g += g * weight;
                bucket.b += b * weight;
                bucket.count += weight;
            }
        }

        const ranked = buckets
            .filter(b => b.count > 0.35)
            .sort((a, b) => b.score - a.score)
            .slice(0, 2);

        return ranked.map(b => {
            // Boost luminance slightly so dark icon colors still glow cleanly as voxels
            let rr = Math.round(b.r / b.count);
            let gg = Math.round(b.g / b.count);
            let bb = Math.round(b.b / b.count);
            const peak = Math.max(rr, gg, bb, 1);
            if (peak < 190) {
                const boost = 205 / peak;
                rr = Math.min(255, Math.round(rr * boost));
                gg = Math.min(255, Math.round(gg * boost));
                bb = Math.min(255, Math.round(bb * boost));
            }
            return [rr, gg, bb];
        });
    }
}
