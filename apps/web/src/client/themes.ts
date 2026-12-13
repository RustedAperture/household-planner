import { shadesOf } from './colour'

export type ThemeName = 'Green' | 'Teal' | 'Blue' | 'Purple' | 'Pink' | 'Grey'
export type ModeName = 'Match phone' | 'Light' | 'Dark'

interface Colours {
  /** Buttons and bars. Its text is white. */
  fill: string
  /** A pale box, and the text that goes on it. */
  soft: string
  onSoft: string
  /** The lighter half of a bar. */
  bar: string
  /** Links and icons on the page itself. */
  link: string
  linkHover: string
}

export const THEMES: Record<ThemeName, { light: Colours; dark: Colours }> = {
  Green: {
    light: { fill: '#17603f', soft: '#e6f1eb', onSoft: '#2c4a3c', bar: '#9cc7b1', link: '#17603f', linkHover: '#0f4a30' },
    dark: { fill: '#1f7a50', soft: '#12291e', onSoft: '#b9d6c7', bar: '#2f5645', link: '#7fd1a8', linkHover: '#ffffff' },
  },
  Teal: {
    light: { fill: '#0f5f6b', soft: '#e2f1f3', onSoft: '#27474c', bar: '#93c5cc', link: '#0f5f6b', linkHover: '#0a4650' },
    dark: { fill: '#1a7683', soft: '#10282c', onSoft: '#b5d3d8', bar: '#2a4d53', link: '#79cbd8', linkHover: '#ffffff' },
  },
  Blue: {
    light: { fill: '#1f4f9c', soft: '#e5edf9', onSoft: '#2b3f5f', bar: '#a3bde3', link: '#1f4f9c', linkHover: '#173c78' },
    dark: { fill: '#2f66c4', soft: '#16233b', onSoft: '#bccbe6', bar: '#2d4470', link: '#93b8f5', linkHover: '#ffffff' },
  },
  Purple: {
    light: { fill: '#5f3d99', soft: '#efe9f8', onSoft: '#443759', bar: '#c1aee0', link: '#5f3d99', linkHover: '#482d76' },
    dark: { fill: '#7650b8', soft: '#251b39', onSoft: '#cfc3e6', bar: '#483670', link: '#c0a3f0', linkHover: '#ffffff' },
  },
  Pink: {
    light: { fill: '#9b2c63', soft: '#f9e8f0', onSoft: '#5b3247', bar: '#dfa6c2', link: '#9b2c63', linkHover: '#77204b' },
    dark: { fill: '#b83a79', soft: '#35172a', onSoft: '#e6bfd2', bar: '#67304c', link: '#f09cc4', linkHover: '#ffffff' },
  },
  Grey: {
    light: { fill: '#4a4a4a', soft: '#ededed', onSoft: '#404040', bar: '#b5b5b5', link: '#4a4a4a', linkHover: '#262626' },
    dark: { fill: '#5c5c5c', soft: '#262626', onSoft: '#d4d4d4', bar: '#404040', link: '#e5e5e5', linkHover: '#ffffff' },
  },
}

/** Colours every theme shares. Names follow shadcn/ui where it has one. */
export const SHARED = {
  light: {
    background: '#f3f3f1', foreground: '#0a0a0a', card: '#ffffff', sheet: '#ffffff', muted: '#ebebe8', 'muted-foreground': '#5a5a5a', track: '#e4e4e1', thumb: '#ffffff',
    border: '#dfdfdc', input: '#cfcfcc', control: '#8a8a8a', warning: '#fdf0cf', 'warning-foreground': '#734503', 'warning-border': '#ecd9a4', over: '#c2740a', danger: '#b42318',
    star: '#e9a13b', 'star-line': '#a15c00', photo: '#ece9e2', toast: '#0a0a0a', 'toast-button': '#2e2e2e',
    'protein': '#f4e6f0', 'protein-foreground': '#7a2d5c', 'vegetarian': '#e6f1eb', 'vegetarian-foreground': '#17603f', 'carb': '#e4ecf8', 'carb-foreground': '#254a80', 'easy': '#fbeed3', 'easy-foreground': '#734503',
  },
  dark: {
    background: '#0a0a0a', foreground: '#fafafa', card: '#171717', sheet: '#171717', muted: '#262626', 'muted-foreground': '#a3a3a3', track: '#1f1f1f', thumb: '#3a3a3a',
    border: '#2e2e2e', input: '#404040', control: '#6b6b6b', warning: '#3b2a0a', 'warning-foreground': '#f2c46d', 'warning-border': '#5c4415', over: '#e9a13b', danger: '#ff9a8f',
    star: '#e9a13b', 'star-line': '#e9a13b', photo: '#2b2926', toast: '#2a2a2a', 'toast-button': '#404040',
    'protein': '#3a1f33', 'protein-foreground': '#eaa6cf', 'vegetarian': '#12291e', 'vegetarian-foreground': '#7fd1a8', 'carb': '#1b2a44', 'carb-foreground': '#9dbdf0', 'easy': '#3b2a0a', 'easy-foreground': '#f2c46d',
  },
} as const

const block = (selector: string, values: Record<string, string>) => `${selector}{${Object.entries(values).map(([k, v]) => `--${k}:${v}`).join(';')}}`

const themeValues = (c: Colours) => ({ primary: c.fill, 'primary-soft': c.soft, 'primary-on-soft': c.onSoft, 'primary-bar': c.bar, link: c.link, 'link-hover': c.linkHover })

export const THEME_CSS = [
  block(':root', { ...SHARED.light, ...themeValues(THEMES.Green.light) }),
  block(':root.dark', { ...SHARED.dark, ...themeValues(THEMES.Green.dark) }),
  ...Object.entries(THEMES).flatMap(([name, { light, dark }]) => [block(`:root[data-theme=${name}]`, themeValues(light)), block(`:root.dark[data-theme=${name}]`, themeValues(dark))]),
].join('')

export const LOOK_KEY = 'planner-look'

/** A theme is one of ours, or a hex colour a person typed. */
export function showLook({ theme, mode }: { theme: string; mode: string }) {
  if (!theme.startsWith('#')) return window.plannerLook({ theme, mode })
  const { light, dark } = shadesOf(theme, { light: SHARED.light.track, dark: SHARED.dark.card })
  window.plannerLook({ theme, mode, own: { light: themeValues(light), dark: themeValues(dark) } })
}

/** Runs before anything is drawn, so a dark screen never flashes white. */
export const LOOK_SCRIPT = `(()=>{let l={};try{l=JSON.parse(localStorage.getItem('${LOOK_KEY}'))||{}}catch{}
const r=document.documentElement,m=matchMedia('(prefers-color-scheme: dark)');
const set=()=>{const d=l.mode==='Dark'||(l.mode!=='Light'&&m.matches);r.classList.toggle('dark',d);r.dataset.theme=l.own?'Own':l.theme||'Green';
for(const k of ${JSON.stringify(Object.keys(themeValues(THEMES.Green.light)))})l.own?r.style.setProperty('--'+k,l.own[d?'dark':'light'][k]):r.style.removeProperty('--'+k);
document.querySelectorAll('meta[name=theme-color]').forEach(t=>t.content=d?'#0a0a0a':'#f3f3f1')};
window.plannerLook=n=>{l=n;try{localStorage.setItem('${LOOK_KEY}',JSON.stringify(n))}catch{};set()};m.addEventListener('change',set);set()})()`
