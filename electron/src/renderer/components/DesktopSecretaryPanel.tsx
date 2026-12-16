import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useActiveCharacter } from '../activeCharacter'
import { useI18n } from '../i18n'
import { desktopCatalogFields } from '../../shared/configCatalog.js'
import { startupValue, type StartupSnapshot } from '../../shared/startupSettings.js'
import type { WorkPageProps } from './work/types'
import ChatPage from './ChatPage'
import WorkPage from './WorkPage'
import FluentIcon from './FluentIcon'
import collection from '../../../../assets/themes/secretary.json'
import palette from '../../../../assets/themes/secretary-inks.json'
import moonlight from '../../../../assets/themes/moonlit/wallpaper.png'
import laboratory from '../../../../assets/images/amadeus_desktop_wallpaper.png'
import rose from '../../../../assets/themes/rose/wallpaper.jpg'
import astral from '../../../../assets/themes/astral/wallpaper.jpg'
import tide from '../../../../assets/themes/tide/wallpaper.jpg'
import amber from '../../../../assets/themes/amber/wallpaper.jpg'
import moonlitPortrait from '../../../../assets/themes/moonlit/portrait.png'
import originalPortrait from '../../../../assets/icons/app/app_icon.png'
import rosePortrait from '../../../../assets/themes/rose/sprite.webp'
import astralPortrait from '../../../../assets/themes/astral/sprite.webp'
import tidePortrait from '../../../../assets/themes/tide/magnolia-archivist.png'
import amberPortrait from '../../../../assets/themes/amber/sprite.webp'
import moonlitRibbon from '../../../../assets/themes/moonlit/ribbon-v2/06.png'
import astralStar from '../../../../assets/themes/astral/star-v2/08.png'
import roseGreeting from '../../../../assets/themes/rose/greeting-v2/05.png'
import tideGreeting from '../../../../assets/themes/tide/greeting-v2/05.png'
import amberGreeting from '../../../../assets/themes/amber/greeting-v2/05.png'
import '../styles/desktopSecretary.css'

const themeKey = 'AMADEUS_SECRETARY_THEME'
const sceneKey = 'AMADEUS_WALLPAPER_SCENE'
const themeField = desktopCatalogFields[themeKey]
const artwork: Record<string, string> = { moonlit: moonlight, original: laboratory, rose, astral, tide, amber }
const portraits: Record<string, string> = { moonlit: moonlitPortrait, original: originalPortrait,
  rose: rosePortrait, astral: astralPortrait, tide: tidePortrait, amber: amberPortrait }
const inks = Object.entries(palette)
const textures = [['veil', '薄雾玻璃'], ['stardust', '星尘'], ['silk', '丝绒'], ['prism', '折光水晶']]
const actions = [['greeting', '打招呼'], ['hand', '展示'], ['notes', '记笔记'],
  ['glance', '回应目光'], ['head', '头饰互动'], ['shoulder', '侧身回应']] as const
type Zone = typeof actions[number][0]
const featuredActions: Record<string, { zone: Zone, name: string, pose: string, greeting?: string }> = {
  moonlit: { zone: 'head', name: '整理发带', pose: moonlitRibbon, greeting: '抚胸问好' },
  astral: { zone: 'hand', name: '掌心摘星', pose: astralStar, greeting: '雀跃问好' },
  rose: { zone: 'greeting', name: '颔首问候', pose: roseGreeting },
  tide: { zone: 'greeting', name: '持册问候', pose: tideGreeting },
  amber: { zone: 'greeting', name: '亮出怀表', pose: amberGreeting },
  original: { zone: 'greeting', name: '实验室问候', pose: originalPortrait },
}

function ActionGallery({ role, play }: { role: typeof collection[number], play: (zone: Zone) => void }) {
  const featured = featuredActions[role.scene]
  return <div className="secretary-actions" role="group" aria-label="角色动作">
    {featured && <button type="button" className="secretary-feature" data-scene={role.scene}
      aria-label={featured.name} aria-describedby="secretary-feature-line"
      style={{ '--choice-art': 'url("' + artwork[role.scene] + '")' } as CSSProperties}
      onClick={() => play(featured.zone)}>
      <img src={featured.pose} alt="" draggable={false} />
      <span className="secretary-feature-role">{role.name}</span>
      <strong>{featured.name}</strong>
      <span id="secretary-feature-line">{role.performance.lines[featured.zone]}</span>
      <span className="secretary-feature-play"><FluentIcon name="Play" size={14} />播放动作</span>
    </button>}
    <div className="secretary-library-grid">
      {actions.filter(([zone]) => zone !== featured?.zone).map(([zone, name]) =>
        <button type="button" key={zone} title={role.performance.lines[zone]} onClick={() => play(zone)}>
          {zone === 'greeting' ? featured?.greeting || name : name}
        </button>)}
    </div>
  </div>
}
const defaults = { background: 'desktop', ink: palette.月白, assistant: 'veil', user: 'prism', assistantInk: palette.月白, userInk: palette.香槟 }
type Look = typeof defaults
type MenuKind = 'role' | 'scene' | 'theme'
type DesktopSettings = StartupSnapshot & { locked?: Record<string, boolean> }

function RolePromptEditor({ characterId, name, send, scope = 'chat' }: {
  scope?: 'chat' | 'work'
  characterId: string
  name: string
  send: WorkPageProps['send']
}) {
  const [draft, setDraft] = useState('')
  const [saved, setSaved] = useState('')
  const [limit, setLimit] = useState(0)
  const [customized, setCustomized] = useState(false)
  const [busy, setBusy] = useState(true)
  const [feedback, setFeedback] = useState('')
  const request = (prompt?: string | null) => send('character.prompt', {
    character_id: characterId, scope, ...(prompt === undefined ? {} : { prompt }),
  })
  const apply = (result: Awaited<ReturnType<WorkPageProps['send']>>) => {
    const value = String(result.prompt ?? '')
    setDraft(value)
    setSaved(value)
    setLimit(Number(result.max_chars))
    setCustomized(result.customized === true)
  }

  useEffect(() => {
    let open = true
    void send('character.prompt', { character_id: characterId, scope }).then(result => {
      if (open) apply(result)
    }).catch(reason => {
      if (open) setFeedback(String(reason.message || reason))
    }).finally(() => { if (open) setBusy(false) })
    return () => { open = false }
  }, [characterId, scope, send])

  async function save(value: string | null) {
    setBusy(true)
    setFeedback('')
    try {
      apply(await request(value))
      setFeedback(value === null ? '已恢复默认。' : scope === 'work' ? '已保存，下次发送工作指令时生效。' : '已保存，从下一条对话生效。')
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  const length = Array.from(draft).length
  return <form className="secretary-role-prompt" onSubmit={event => { event.preventDefault(); void save(draft) }}>
    <label htmlFor="secretary-role-prompt">{name} · {scope === 'work' ? '工作回复提示词' : '中文角色提示词'}</label>
    <textarea id="secretary-role-prompt" value={draft} disabled={busy || !limit} spellCheck={false}
      onChange={event => setDraft(event.target.value)} />
    <div className="secretary-prompt-actions">
      <button type="button" disabled={busy || (!customized && draft === saved)} onClick={() => void save(null)}>恢复默认</button>
      <span>{limit ? `${length} / ${limit}` : ''}</span>
      <button type="submit" disabled={busy || !limit || !draft.trim() || draft === saved || length > limit}>保存提示词</button>
    </div>
    {feedback && <p role="status">{feedback}</p>}
  </form>
}

type VoiceProfile = {
  warmth: number; liveliness: number; intensity: number; speed: number
  mood: string; style: string; voice: string
}
const voiceStyles: Record<string, Partial<VoiceProfile>> = {
  '轻声软萌': { style: '轻声柔软，稍显害羞，句尾放轻', mood: 'shy', warmth: 94, liveliness: 54, intensity: 70, speed: 94 },
  '元气甜声': { style: '清亮活泼，带笑意和轻快起伏', mood: 'happy', warmth: 80, liveliness: 92, intensity: 84, speed: 106 },
  '月夜耳语': { style: '轻柔安静，慢慢说，给人留出思考的时间', mood: 'gentle', warmth: 92, liveliness: 32, intensity: 58, speed: 89 },
  '知心陪伴': { style: '先倾听再安慰，语气温暖放松', mood: 'comfort', warmth: 98, liveliness: 44, intensity: 76, speed: 93 },
  '好奇俏皮': { style: '机灵俏皮，疑问处微微扬起', mood: 'curious', warmth: 72, liveliness: 82, intensity: 72, speed: 102 },
  '优雅从容': { style: '从容有礼，吐字柔和，停顿克制', mood: 'gentle', warmth: 78, liveliness: 50, intensity: 44, speed: 98 },
  '清冷理性': { style: '冷静理性，措辞简洁，突出关键事实', mood: 'serious', warmth: 40, liveliness: 35, intensity: 50, speed: 98 },
  '干练汇报': { style: '清晰干练，先说结论和关键数字', mood: 'serious', warmth: 60, liveliness: 72, intensity: 62, speed: 108 },
}
type VoiceSettings = {
  defaults: VoiceProfile
  profile: VoiceProfile; moods: Record<string, string>; reading: boolean; preview_model: string; preview_backend: string
  voice_choices: Record<string, string>; default_voice: string
}
type VoiceSample = { key: string; profile: VoiceProfile; audio: Blob }

function RoleVoiceEditor({ characterId, send }: { characterId: string; send: WorkPageProps['send'] }) {
  const [information, setInformation] = useState<VoiceSettings | null>(null)
  const [profile, setProfile] = useState<VoiceProfile | null>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)
  const [samples, setSamples] = useState<VoiceSample[]>([])
  const [playing, setPlaying] = useState<VoiceSample | null>(null)
  const autoplay = useRef(false)
  const currentEditor = useRef<AbortController | null>(null)
  function stopPreview() {
    autoplay.current = false
    if (!audio.current) return
    audio.current.pause()
    URL.revokeObjectURL(audio.current.src)
    audio.current = null
    setPlaying(null)
  }
  async function play(sample: VoiceSample) {
    stopPreview()
    setStatus('')
    const player = new Audio(URL.createObjectURL(sample.audio))
    audio.current = player
    setPlaying(sample)
    player.onended = () => { if (audio.current === player) stopPreview() }
    try {
      await player.play()
    } catch {
      if (audio.current !== player) return
      stopPreview()
      setStatus('试听播放失败，请检查音频输出。')
    }
  }
  useEffect(() => {
    const controller = new AbortController()
    currentEditor.current = controller
    void send('character.voice', { character_id: characterId }).then(result => {
      if (controller.signal.aborted) return
      const data = result as unknown as VoiceSettings
      setInformation(data)
      setProfile(data.profile)
    }).catch(reason => { if (!controller.signal.aborted) setStatus(String(reason.message || reason)) })
    return () => { controller.abort(); stopPreview() }
  }, [characterId, send])

  async function perform(action: 'preview' | 'save') {
    if (!profile) return
    const signal = currentEditor.current?.signal
    stopPreview()
    autoplay.current = action === 'preview'
    setBusy(true)
    setStatus(action === 'preview' ? '正在合成试听…' : '')
    try {
      const result = await send('character.voice', { character_id: characterId, action, profile })
      if (signal?.aborted) return
      if (action === 'preview') {
        const bytes = Uint8Array.from(atob(String(result.audio)), ch => ch.charCodeAt(0))
        const sample = { key: JSON.stringify(profile), profile, audio: new Blob([bytes], { type: 'audio/wav' }) }
        // Only this role editor retains the two takes. Edits made while
        // synthesis was running must never start an outdated voice.
        setSamples(previous => [sample, ...previous.filter(item => item.key !== sample.key)].slice(0, 2))
        if (autoplay.current) await play(sample)
        else setStatus('上一版已合成，可对比试听。')
      } else {
        setProfile(current => current === profile ? (result as unknown as VoiceSettings).profile : current)
        setStatus('已保存提交时的语音设置。')
      }
    } catch (reason) {
      if (!signal?.aborted) setStatus(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }

  if (!profile || !information) return <p role="status">{status || '正在读取语音设置…'}</p>
  const sliders = [
    ['warmth', '温柔程度', 0, 100], ['liveliness', '活泼程度', 0, 100],
    ['intensity', '情绪表现强度', 0, 100], ['speed', '语速', 70, 135],
  ] as const
  const voices = information.voice_choices || {}
  const activeVoice = profile.voice || information.default_voice
  const presets: Record<string, Partial<VoiceProfile>> = { '角色原设': information.defaults, ...voiceStyles }
  const matched = Object.entries(presets).find(([, preset]) => preset && Object.entries(preset)
    .every(([k, v]) => k === 'voice' || profile[k as keyof VoiceProfile] === v))?.[0]
  const key = JSON.stringify(profile)
  const current = samples.find(sample => sample.key === key)
  const previous = samples.find(sample => sample.key !== key)
  const comparison = playing ?? previous
  const describe = (sample: VoiceSample) => {
    const { mood, speed, warmth, liveliness, intensity, voice } = sample.profile
    return [voices[voice || information.default_voice], information.moods[mood], '语速 ' + speed + '%',
      '温柔 ' + warmth + '%', '活泼 ' + liveliness + '%', '情绪 ' + intensity + '%'].filter(Boolean).join(' · ')
  }
  return <div className="secretary-voice-editor" onChangeCapture={() => {
    stopPreview()
    if (!busy) setStatus('')
  }}>
    <p>{information.reading ? information.preview_model + ' · 可试听' : '在「设置 → 语音」中启用角色配音后即可试听。'}</p>
    <label>风格预设<select aria-label="风格预设" value={matched || ''} onChange={event =>
      setProfile({ ...profile, ...presets[event.target.value], voice: profile.voice })}>
      <option value="" disabled>自定义</option>
      {Object.keys(presets).map(key => <option key={key}>{key}</option>)}
    </select></label>
    {sliders.map(([key, label, min, max]) => <label key={key} className="secretary-voice-slider">
      <span>{label}</span><output>{profile[key]}%</output>
      <input type="range" aria-label={label} min={min} max={max} aria-valuetext={profile[key] + '%'}
        style={{ '--filled': (profile[key] - min) * 100 / (max - min) + '%' } as CSSProperties}
        value={profile[key]} onChange={event => setProfile({ ...profile, [key]: Number(event.target.value) })} />
    </label>)}
    <label>默认语气 <select value={profile.mood} onChange={event => setProfile({ ...profile, mood: event.target.value })}>
      {Object.entries(information.moods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <label title={information.preview_backend !== 'mimo' ? '风格文字供支持自然语言控制的语音后端使用' : '描述这个角色一贯的说话风格'}>
      声音风格 <input value={profile.style} maxLength={240} onChange={event => setProfile({ ...profile, style: event.target.value })} />
    </label>
    <label>固定音色 {Object.keys(voices).length > 0
      ? <select value={profile.voice} onChange={event => setProfile({ ...profile, voice: event.target.value })}>
          <option value="">角色默认 · {voices[information.default_voice]}</option>
          {profile.voice && !voices[activeVoice] && <option value={profile.voice} disabled>{profile.voice}（旧后端）</option>}
          {Object.entries(voices).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      : <input value={profile.voice} maxLength={80} placeholder="使用后端默认音色"
          onChange={event => setProfile({ ...profile, voice: event.target.value })} />}</label>
    <div className="secretary-prompt-actions">
      <button type="button" disabled={busy || !information.preview_model}
        onClick={() => void (current ? play(current) : perform('preview'))}><FluentIcon name="Play" size={14} />{current ? '重播当前' : '试听同一句'}</button>
      {previous && <button type="button" disabled={busy} title={describe(previous)}
        onClick={() => void play(previous)}>试听上一版</button>}
      {current && !playing && <button type="button" disabled={busy} onClick={() => void perform('preview')}>重新合成</button>}
      {playing && <button type="button" onClick={stopPreview}>停止</button>}
      <button type="button" disabled={busy} onClick={() => void perform('save')}>保存语音人格</button>
    </div>
    {comparison && <div className="secretary-voice-playing">
      <span role="status">{comparison === current ? '当前' : '上一版'} · {describe(comparison)}</span>
      {comparison !== current && <button type="button" disabled={busy}
        onClick={() => setProfile(comparison.profile)}>套用</button>}
    </div>}
    {status && <p role="status">{status}</p>}
  </div>
}

function readLook(storageKey: string): Look {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(storageKey) || '{}') } }
  catch { return defaults }
}

export default function DesktopSecretaryPanel({ surface, send, subscribe, connected }: WorkPageProps & {
  surface: 'bar' | 'chat' | 'work'
}) {
  const { t } = useI18n()
  const character = useActiveCharacter()
  const activeRole = collection.find(item => item.role === character?.character_id)
  const [theme, setTheme] = useState(String(themeField.default))
  const [scene, setScene] = useState('')
  const [settings, setSettings] = useState<DesktopSettings | null>(null)
  const [switching, setSwitching] = useState(false)
  const [error, setError] = useState('')
  const [menu, setMenu] = useState<MenuKind | 'prompt' | 'voice' | 'actions' | null>(null)
  const menuTrigger = useRef<HTMLButtonElement | null>(null)
  const styleKey = 'amadeus.secretary.appearance.' + surface
  const [look, setLook] = useState(() => readLook(styleKey))
  const openLook = useRef<HTMLDetailsElement>(null)
  const popupRoot = useRef<HTMLElement>(null)
  const motif = activeRole?.performance.motif

  function changeLook(key: keyof Look, value: string) {
    const next = { ...look, [key]: value }
    setLook(next)
    localStorage.setItem(styleKey, JSON.stringify(next))
  }

  useEffect(() => {
    document.documentElement.classList.add('secretary-surface')
    let mounted = true
    const refresh = () => {
      void window.amadeus?.getDesktopSettings().then(snapshot => {
        if (!mounted) return
        setSettings(snapshot)
        setTheme(String(startupValue(themeKey, snapshot, themeField.default)))
      }).catch(() => {})
    }
    refresh()
    let sceneRevision = 0
    const updateScene = (snapshot: Record<string, unknown>) => {
      if (mounted && typeof snapshot.scene === 'string') setScene(snapshot.scene)
    }
    const unsubscribeScene = subscribe('wallpaper.appearance.changed', result => {
      sceneRevision++
      updateScene(result)
    })
    if (connected) {
      void send('wallpaper.appearance').then(result => {
        if (sceneRevision === 0) updateScene(result)
      }).catch(() => {})
    }
    const unsubscribe = window.amadeus?.onDesktopThemeChanged(refresh)
    return () => {
      mounted = false
      unsubscribeScene()
      unsubscribe?.()
      document.documentElement.classList.remove('secretary-surface')
    }
  }, [connected, send, subscribe])

  useEffect(() => {
    if (surface === 'bar') void window.amadeus?.setSecretaryMenuOpen(Boolean(menu))
  }, [menu, surface])

  useEffect(() => {
    if (surface === 'bar') return
    let animation: Animation | undefined
    const unsubscribe = window.amadeus?.onSecretaryActivity(activity => {
      if (activity !== surface || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const node = popupRoot.current
      if (!node) return
      animation?.cancel()
      animation = node.animate([
        { opacity: 0, clipPath: motif === 'stars' ? 'circle(0% at 94% 35%)' : 'inset(14% 0 14% 88% round 18px)' },
        { opacity: 1, clipPath: motif === 'stars' ? 'circle(127% at 94% 35%)' : 'inset(0 0 0 0 round 18px)' },
      ], { duration: surface === 'work' ? 360 : 430, easing: 'cubic-bezier(.18,.83,.25,1)' })
    })
    return () => { unsubscribe?.(); animation?.cancel() }
  }, [surface, motif])

  useEffect(() => {
    if (surface === 'bar') return
    const dismiss = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.key !== 'Escape') return
      if (openLook.current?.open) openLook.current.open = false
      else void window.amadeus?.hideSecretaryPopup()
      event.preventDefault()
    }
    document.addEventListener('keydown', dismiss)
    return () => document.removeEventListener('keydown', dismiss)
  }, [surface])

  function closeMenu() {
    setMenu(null)
    menuTrigger.current?.focus()
  }

  async function selectAppearance(kind: MenuKind, value: string) {
    const desktop = window.amadeus
    if (!desktop || switching) return
    const key = kind === 'role' ? 'AMADEUS_CHARACTER_ID' : kind === 'scene' ? sceneKey : themeKey
    if (kind !== 'theme') setSwitching(true)
    setError('')
    try {
      if (kind !== 'theme') await send('wallpaper.appearance', { [kind]: value })
      const values: Record<string, string> = { [key]: value }
      if (kind === 'role') values.AMADEUS_SPRITEFORGE_CHARACTER = value === 'kurisu' ? 'kurisu' : 'moonlit'
      const result = await desktop.updateDesktopSettings({ values })
      if (!result.ok) throw new Error(result.error)
      // Scene updates come from the host. Another window may have changed
      // the scene while this preference was being saved.
      if (kind === 'theme') setTheme(value)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setSwitching(false)
    }
  }

  const menus = {
    role: { title: 'Switch character', selected: character?.character_id, options: collection.map(item => ({ id: item.role, label: item.name, picture: portraits[item.scene] })) },
    scene: { title: 'Wallpaper background', selected: scene, options: collection.map(item => ({ id: item.scene, label: item.wallpaper, picture: artwork[item.scene] })) },
    theme: { title: 'Desktop secretary theme', selected: theme, options: (themeField.options || []).map(option => typeof option === 'string'
      ? { id: option, label: option, picture: '' } : { id: option.value, label: t(option.label['en-US']), picture: '' }) },
  }
  const activeMenu = menu && menu !== 'prompt' && menu !== 'voice' && menu !== 'actions' ? menus[menu] : null

  async function playAction(zone: string) {
    setError('')
    try {
      if (!await window.amadeus?.playSecretaryAction(zone)) {
        setError('请先收起对话或工作面板。')
      }
    } catch {
      setError('桌面场景暂未就绪。')
    }
  }

  async function openPopup(kind: 'chat' | 'work') {
    closeMenu()
    await window.amadeus?.toggleSecretaryPopup(kind)
  }

  if (surface === 'bar') return <section className="desktop-secretary secretary-shortcuts" data-crystal={theme}
    style={{ '--role-accent': activeRole?.accent } as CSSProperties}
    onBlur={event => { if (menu !== 'prompt' && menu !== 'voice' && !event.currentTarget.contains(event.relatedTarget)) setMenu(null) }}
    onKeyDown={event => { if (event.key === 'Escape' && menu) closeMenu() }}>
    <nav aria-label={t('Desktop secretary')}>
      <button type="button" className="secretary-identity" aria-label={t('Switch character')}
        disabled={!connected || !character || switching || settings?.locked?.AMADEUS_CHARACTER_ID || settings?.locked?.AMADEUS_SPRITEFORGE_CHARACTER}
        onClick={event => { menuTrigger.current = event.currentTarget; setMenu(menu === 'role' ? null : 'role') }}>
        <img src={portraits[activeRole?.scene || 'moonlit']} alt="" />
        <span className="secretary-wordmark">{activeRole?.name.split(' · ')[0].replace(/^原版/, '') || character?.short_name || 'Amadeus'}</span>
      </button>
      <button type="button" className="secretary-primary" onClick={() => void openPopup('chat')}>
        <FluentIcon name="Chat" />{t('Chat')}
      </button>
      <button type="button" className="secretary-primary" onClick={() => void openPopup('work')}>
        <FluentIcon name="Work" />工作
      </button>
      <button type="button" className="secretary-library" aria-expanded={Boolean(menu)} aria-controls="secretary-options"
        onClick={event => { menuTrigger.current = event.currentTarget; setMenu(menu ? null : 'scene') }}>
        外观<FluentIcon name="ChevronRight" size={14} />
      </button>
    </nav>
    {menu && <div id="secretary-options" className="secretary-options" data-menu={menu}>
      <div className="secretary-library-tabs" aria-label="外观分类">
        {(['role', 'scene', 'theme'] as const).map((kind, index) => <button key={kind} type="button" aria-pressed={menu === kind}
          onClick={() => setMenu(kind)}>{['角色', '壁纸', '主题'][index]}</button>)}
        <button type="button" aria-pressed={menu === 'actions'} disabled={!connected || !activeRole || switching}
          onClick={() => setMenu('actions')}>动作</button>
        <button type="button" aria-pressed={menu === 'prompt'} disabled={!connected || !character || switching}
          onClick={() => setMenu('prompt')}>提示词</button>
        <button type="button" aria-pressed={menu === 'voice'} disabled={!connected || !character || switching}
          onClick={() => setMenu('voice')}>语音人格</button>
        <button type="button" className="secretary-library-settings" aria-label={t('Open Amadeus')} title={t('Open Amadeus')}
          onClick={() => { closeMenu(); void window.amadeus?.focusMainWindow() }}><FluentIcon name="Setting" size={16} /></button>
      </div>
      {menu === 'prompt' && character && <RolePromptEditor key={character.character_id}
        characterId={character.character_id} name={character.ui_name || character.short_name} send={send} />}
      {menu === 'voice' && character && <RoleVoiceEditor key={character.character_id} characterId={character.character_id} send={send} />}
      {menu === 'actions' && activeRole && <ActionGallery role={activeRole} play={playAction} />}
      {activeMenu && menu !== 'prompt' && menu !== 'voice' && menu !== 'actions' && <div className="secretary-library-grid" role="group" aria-label={t(activeMenu.title)}>
        {activeMenu.options.map(option => <button key={option.id} type="button" aria-pressed={activeMenu.selected === option.id}
          disabled={menu === 'role' && (!connected || switching || settings?.locked?.AMADEUS_CHARACTER_ID || settings?.locked?.AMADEUS_SPRITEFORGE_CHARACTER)
            || menu === 'scene' && (!connected || switching || settings?.locked?.[sceneKey])
            || menu === 'theme' && settings?.locked?.[themeKey]}
          style={option.picture ? { '--choice-art': 'url("' + option.picture + '")' } as CSSProperties : undefined}
          onClick={() => { closeMenu(); if (activeMenu.selected !== option.id) void selectAppearance(menu, option.id) }}>
          <span>{option.label}</span>{activeMenu.selected === option.id && <FluentIcon name="Checkmark" />}
        </button>)}
      </div>}
    </div>}
    {error && <p className="desktop-secretary-message" role="alert" title={error}>{error}</p>}
    {switching && <p className="desktop-secretary-message" role="status">{t('Applying desktop selection…')}</p>}
  </section>

  const textField = (label: string, key: 'ink' | 'assistantInk' | 'userInk') => <label>{label}
    <select aria-label={label} value={inks.some(([, color]) => color === look[key]) ? look[key] : ''} onChange={event => { if (event.target.value) changeLook(key, event.target.value) }}>
      <option value="" disabled>自定义</option>
      {inks.map(([name, color]) => <option key={color} value={color}>{name}</option>)}
    </select>
    <input type="color" aria-label={label + '自定义'} value={look[key]} onChange={event => changeLook(key, event.target.value)} />
  </label>
  const textureField = (label: string, key: 'assistant' | 'user') => <label>{label}
    <select aria-label={label} value={look[key]} onChange={event => changeLook(key, event.target.value)}>
      {textures.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
  </label>
  const bg = artwork[look.background] || artwork[scene]
  const style = {
    '--secretary-picture': bg ? 'url("' + bg + '")' : 'none',
    '--secretary-ink': look.ink,
    '--assistant-ink': look.assistantInk,
    '--user-ink': look.userInk,
    '--role-accent': activeRole?.accent,
  } as CSSProperties

  return <section ref={popupRoot} className="desktop-secretary secretary-popup" data-crystal={theme} style={style}
    data-assistant-texture={look.assistant} data-user-texture={look.user} data-surface={surface}>
    <header className="desktop-secretary-title">
      {activeRole && <img className="secretary-banner-portrait" src={portraits[activeRole.scene]} alt={activeRole.name} />}
      <strong>{character?.ui_name || t('Chat')}{surface === 'work' && ' · 工作'}</strong>
      <nav className="secretary-mode-switch" aria-label="桌面模式">
        <button type="button" aria-current={surface === 'chat' ? 'true' : undefined} onClick={() => { if (surface !== 'chat') void openPopup('chat') }}>对话</button>
        <button type="button" aria-current={surface === 'work' ? 'true' : undefined} onClick={() => { if (surface !== 'work') void openPopup('work') }}>工作</button>
      </nav>
      <details ref={openLook} className="secretary-look">
        <summary aria-label="外观" title="外观"><FluentIcon name="Palette" /></summary>
        <div className="secretary-look-sheet">
          <h2>{surface === 'chat' ? '对话外观' : '工作外观'}</h2>
          <nav className="secretary-options-tabs">
            <button type="button" aria-pressed={!menu} onClick={() => setMenu(null)}>画面</button>
            <button type="button" aria-pressed={menu === 'prompt'} onClick={() => setMenu('prompt')}>提示词</button>
            <button type="button" aria-pressed={menu === 'voice'} onClick={() => setMenu('voice')}>语音人格</button>
          </nav>
          {menu === 'prompt' && character && <RolePromptEditor key={character.character_id}
            scope={surface} characterId={character.character_id} name={character.ui_name} send={send} />}
          {menu === 'voice' && character && <RoleVoiceEditor key={character.character_id} characterId={character.character_id} send={send} />}
          {!menu && <>
          <label>桌面角色
            <select aria-label="桌面角色" value={character?.character_id || ''}
              disabled={!connected || switching || settings?.locked?.AMADEUS_CHARACTER_ID}
              onChange={event => void selectAppearance('role', event.target.value)}>
              {!activeRole && <option value={character?.character_id || ''}>{character?.ui_name || '正在读取'}</option>}
              {collection.map(option => <option key={option.role} value={option.role}>{option.name}</option>)}
            </select>
          </label>
          <label>桌面壁纸
            <select aria-label="桌面壁纸" value={scene} disabled={!connected || switching || settings?.locked?.[sceneKey]}
              onChange={event => void selectAppearance('scene', event.target.value)}>
              {!scene && <option value="">正在读取</option>}
              {collection.map(option => <option key={option.scene} value={option.scene}>{option.wallpaper}</option>)}
            </select>
          </label>
          <label>窗口背景
            <select aria-label="窗口背景来源" value={look.background} onChange={event => changeLook('background', event.target.value)}>
              <option value="desktop">跟随桌面壁纸</option>
              {collection.map(option => <option key={option.scene} value={option.scene}>{option.wallpaper}</option>)}
            </select>
          </label>
          <div className="secretary-look-gallery" role="group" aria-label="窗口背景">
            {collection.map(option => <button key={option.scene} type="button" aria-pressed={look.background === option.scene}
              style={{ '--choice-art': 'url("' + artwork[option.scene] + '")' } as CSSProperties}
              onClick={() => changeLook('background', option.scene)}>{option.wallpaper}</button>)}
          </div>
          {textField('界面文字', 'ink')}
          {textField('回复文字', 'assistantInk')}
          {textField('提问文字', 'userInk')}
          {textureField('回复气泡背景', 'assistant')}
          {textureField('提问气泡背景', 'user')}
          </>}
          {error && <p role="alert">{error}</p>}
          <button type="button" onClick={() => { if (openLook.current) openLook.current.open = false }}>完成</button>
        </div>
      </details>
      <button type="button" className="secretary-icon-button" aria-label={t('Close')}
        onClick={() => void window.amadeus?.hideSecretaryPopup()}><FluentIcon name="Dismiss" /></button>
    </header>
    <div className="desktop-secretary-tab">
      {surface === 'chat'
        ? <ChatPage compact send={send} subscribe={subscribe} connected={connected}
          renderActive={false} renderAssetUrl="" renderRequested={false} onToggleRender={() => {}} />
        : <WorkPage compact send={send} subscribe={subscribe} connected={connected} />}
    </div>
  </section>
}
