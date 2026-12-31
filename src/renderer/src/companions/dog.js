import animsManifest from '../assets/dog-sprite/anims/anims.json'
import companionsMeta from '../../../main/companionsMeta.json'

const stripModules = import.meta.glob('../assets/dog-sprite/anims/*.png', { query: '?url', import: 'default' })

const stripLoaders = {}
for (const [path, loader] of Object.entries(stripModules)) {
  const name = path.split('/').pop().replace(/\.png$/, '')
  stripLoaders[name] = loader
}

const hpStripModules = import.meta.glob('../assets/dog-sprite/anims/headphones/*.png', { query: '?url', import: 'default' })

const hpStripLoaders = {}
for (const [path, loader] of Object.entries(hpStripModules)) {
  const name = path.split('/').pop().replace(/(?:-headphones)?\.png$/, '')
  hpStripLoaders[name] = loader
}

export const DOG_ANIM_ALIASES = {
  idle: { anim: 'idle' },
  walk: { anim: 'walk' },
  trot: { anim: 'trot' },
  run: { anim: 'run' },
  stalk: { anim: 'walk' },
  sleep: { anim: 'sleep' },
  eat: { anim: 'eat' },
  drink: { anim: 'drink', mode: 'loop' },
  fall: { anim: 'fall' },
  drag: { anim: 'drag' },
  pet: { anim: 'pet' },
  purr: { anim: 'pet' },
  talk: { anim: 'bark' },
  bark: { anim: 'bark' },
  typing: { anim: 'typing' },
  typingfast: { anim: 'typing', fpsMultiplier: 1.6 },
  stretch: { anim: 'stretch' },
  wakeup: { anim: 'wakeup' },
  yawn: { anim: 'wakeup' },
  sad: { anim: 'hungry' },
  hungry: { anim: 'hungry' },
  thirsty: { anim: 'thirsty' },
  curious: { anim: 'headtilt' },
  lookaround: { anim: 'headtilt' },
  headtilt: { anim: 'headtilt' },
  annoyed: { anim: 'hungry' },
  toyplay: { anim: 'playbow' },
  play: { anim: 'playbow' },
  playbow: { anim: 'playbow' },
  crouch: { anim: 'playbow' },
  crouchpounce: { anim: 'playbow' },
  pounce: { anim: 'playbow' },
  jump: { anim: 'playbow' },
  proud: { anim: 'sitwag' },
  sitwag: { anim: 'sitwag' },
  sitdown: { anim: 'idle' },
  standup: { anim: 'idle' },
  standidle: { anim: 'idle' },
  tailflick: { anim: 'sitwag' },
  groom: { anim: 'idle' },
  loaf: { anim: 'idle' },
  gift: { anim: 'idle' },
  knockoff: { anim: 'idle' },
  siderest: { anim: 'idle' },
  land: { anim: 'land' },
}

const dogMeta = companionsMeta.COMPANIONS_META.dog

export default {
  ...dogMeta,
  animsManifest,
  defaultManifest: null,
  defaultSheetSrc: null,
  stripLoaders,
  hpStripLoaders,
  animAliases: DOG_ANIM_ALIASES,
  bannerFile: 'dog-banner.webp',
  sidebarFile: 'sidebar-dog.webp',
}
