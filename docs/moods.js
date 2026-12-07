// Moods = paquetes de ajustes + tema visual. Efectos = formas de componer el collage.
window.EFFECTS = {
  collage: 'Collage', grid: 'Cuadrícula', polaroid: 'Polaroids',
  kaleidoscope: 'Caleidoscopio', vortex: 'Vórtice', tunnel: 'Túnel', photomosaic: 'Fotomosaico',
};
window.MOTIONS = { calm: 'Calmo', pulse: 'Pulso', glitch: 'Glitch', sway: 'Vaivén' };
window.FILTERS = { none: 'Color', gray: 'Blanco y negro', sepia: 'Sepia', duotone: 'Dúo-tono', pop: 'Pop saturado', dreamy: 'Soñado', noir: 'Noir', acid: 'Ácido', vapor: 'Vapor' };
window.MOODS = {
  default: { label: 'Clásico', cards: null, settings: { effect: 'collage', filter: 'none', gap: 6, overlap: 12, rotation: 4, motion: 'calm', captions: true, density: 14, textRain: 50, mix: { art: 30, photo: 22, drawing: 12, quote: 16, poem: 8, word: 12 } } },
  edgy: { label: 'Edgy', cards: [['#000', '#d7ff00'], ['#e10600', '#000'], ['#f2f2f2', '#000'], ['#111', '#ff2a6d']],
    settings: { effect: 'collage', filter: 'acid', gap: 0, overlap: 28, rotation: 9, motion: 'glitch', captions: false, density: 20, textRain: 80, mix: { art: 8, photo: 26, drawing: 26, quote: 14, poem: 0, word: 26 } } },
  pop: { label: 'Pop', cards: [['#ff2e93', '#fff176'], ['#00e5ff', '#1a0033'], ['#ffe600', '#ff2e93'], ['#7cff00', '#1a0033']],
    settings: { effect: 'grid', filter: 'pop', gap: 12, overlap: 0, rotation: 2, motion: 'pulse', captions: false, density: 16, textRain: 65, mix: { art: 20, photo: 30, drawing: 8, quote: 10, poem: 0, word: 32 } } },
  princess: { label: 'Princess', sparkles: true, cards: [['#ffd6e8', '#8b2c63'], ['#f3e1ff', '#6a3d8f'], ['#fff3d1', '#a1763a'], ['#e2f1ff', '#4f6d9a']],
    settings: { effect: 'polaroid', filter: 'dreamy', gap: 8, overlap: 15, rotation: 6, motion: 'sway', captions: false, density: 12, textRain: 55, mix: { art: 30, photo: 18, drawing: 8, quote: 18, poem: 20, word: 6 } } },
  noir: { label: 'Noir', cards: [['#0e0e0e', '#e8e8e8'], ['#e8e8e8', '#0e0e0e']],
    settings: { effect: 'collage', filter: 'noir', gap: 2, overlap: 8, rotation: 2, motion: 'calm', captions: true, density: 12, textRain: 40, mix: { art: 18, photo: 40, drawing: 16, quote: 14, poem: 12, word: 0 } } },
  vaporwave: { label: 'Vaporwave', cards: [['#2b0a4e', '#00fff0'], ['#ff71ce', '#2b0a4e'], ['#01cdfe', '#2b0a4e'], ['#b967ff', '#fffb96']],
    settings: { effect: 'tunnel', filter: 'vapor', gap: 0, overlap: 0, rotation: 6, motion: 'pulse', captions: false, density: 10, textRain: 60, mix: { art: 48, photo: 14, drawing: 8, quote: 4, poem: 0, word: 26 } } },
  psychedelic: { label: 'Psicodélico', cards: [['#ff0080', '#fff700'], ['#00ffd5', '#3a0066'], ['#ff7a00', '#003cff'], ['#7a00ff', '#c6ff00']],
    settings: { effect: 'kaleidoscope', segments: 10, filter: 'pop', gap: 0, overlap: 20, rotation: 10, motion: 'pulse', captions: false, density: 14, textRain: 75, mix: { art: 36, photo: 26, drawing: 8, quote: 4, poem: 0, word: 26 } } },
  vintage: { label: 'Vintage', cards: [['#f1e6c8', '#3a2c1a'], ['#e8d9b5', '#5b3a1e'], ['#d9c9a0', '#2e2216']],
    settings: { effect: 'polaroid', filter: 'sepia', gap: 8, overlap: 14, rotation: 8, motion: 'calm', captions: true, density: 12, textRain: 40, mix: { art: 22, photo: 30, drawing: 12, quote: 14, poem: 18, word: 4 } } },
  gallery: { label: 'Galería', cards: [['#fafafa', '#222']],
    settings: { effect: 'grid', filter: 'none', gap: 26, overlap: 0, rotation: 0, motion: 'calm', captions: true, density: 6, textRain: 18, mix: { art: 72, photo: 0, drawing: 14, quote: 10, poem: 4, word: 0 } } },
};
