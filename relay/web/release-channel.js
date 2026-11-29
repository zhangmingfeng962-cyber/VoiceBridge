export const preview = typeof document !== 'undefined' && document.documentElement.dataset.channel === 'preview';
export const desktopScheme = preview ? 'voicebridge-preview' : 'voicebridge';
