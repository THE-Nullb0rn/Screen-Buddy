import defaultManifest from '../assets/cat-sprite/manifest.json'
import defaultSheetSrc from '../assets/cat-sprite/spritesheet.png'
import animsManifest from '../assets/cat-sprite/anims/anims.json'
import companionsMeta from '../../../main/companionsMeta.json'

const stripModules = import.meta.glob('../assets/cat-sprite/anims/*.png', { query: '?url', import: 'default' })

const stripLoaders = {}
for (const [path, loader] of Object.entries(stripModules)) {
  const name = path.split('/').pop().replace(/\.png$/, '')
  stripLoaders[name] = loader
}

const hpStripModules = import.meta.glob('../assets/cat-sprite/anims/headphones/*.png', { query: '?url', import: 'default' })

const hpStripLoaders = {}
for (const [path, loader] of Object.entries(hpStripModules)) {
  const name = path.split('/').pop().replace(/\.png$/, '')
  hpStripLoaders[name] = loader
}

export const CAT_ANIM_ALIASES = {
  crouch: { anim: 'crouchpounce' },
  pounce: { anim: 'crouchpounce' },
}

const catMeta = companionsMeta.COMPANIONS_META.cat

export default {
  ...catMeta,
  animsManifest,
  defaultManifest,
  defaultSheetSrc,
  stripLoaders,
  hpStripLoaders,
  animAliases: CAT_ANIM_ALIASES,
  bannerFile: 'banner.webp',
  sidebarFile: 'sidebar-cat.webp',
}
