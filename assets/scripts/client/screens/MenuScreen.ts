import { modResources } from '@/client/content/ModResources'
import { _decorator, BlockInputEvents, Color, Component, director, Director, type EventKeyboard, Node, Sprite, sys } from 'cc'
import { DEBUG } from 'cc/env'
import { preloadAssets } from '@/client/content/PreloadAssets'
import { waitForPreloadFrame } from '@/client/content/preloadTasks'
import { uiNode } from '@/client/view/uiNode'
import { uiAreaEdge } from '@/client/view/ClientViewport'
import { UI, type UIButtonOptions } from '@/client/ui/UI'
import { MENU_PAGES, type MenuAction, type MenuDialogId, type MenuPageId } from './MenuPages'
import { MainMenuScreen } from './MainMenuScreen'
import { PageFade } from './PageFade'
import { MusicSystem } from '@/client/music/MusicSystem'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { WindowStack } from '@/client/ui/WindowStack'
import { showChallengeScreen } from './ChallengeScreen'
import { showMenuPageControls } from './MenuPageControls'
import { StartupScreen } from './StartupScreen'
import { showAlmanacScreen, type AlmanacSelection } from './AlmanacScreen'
import { StoreScreen } from './StoreScreen'
import { AchievementScreen } from './AchievementScreen'
import { showAwardScreen } from './AwardScreen'
import { AwardAchievements } from './AwardAchievements'
import { showScreenAnimations } from './ScreenAnimations'

const { ccclass } = _decorator

export interface PreparedMenuPage {
    id: MenuPageId
    root: Node
    retainPrevious?: boolean
    /** What it does as it comes up; the loading screen's is its loading, over when this resolves. */
    enter?: () => void | Promise<void>
}

@ccclass('MenuScreen')
export class MenuScreen extends Component {
    onNavigate: (action: MenuAction) => void | Promise<void> = () => {}
    onOpenDialog: (id: MenuDialogId) => void | Promise<void> = () => {}
    /** A page's keys while it is the window on top. */
    onPageKey: (id: MenuPageId, event: EventKeyboard) => boolean = () => false
    private page: PreparedMenuPage | null = null
    private retainedPage: PreparedMenuPage | null = null
    private mainMenu: MainMenuScreen | null = null
    private mainPreparation: Promise<PreparedMenuPage> | null = null
    private achievementPreparation: Promise<PreparedMenuPage> | null = null
    private almanacSelection: AlmanacSelection = { plant: 0, zombie: 0 }
    /** The entry the next almanac page opens on, instead of the first (AlmanacDialog::ShowZombie). */
    private almanacPreset: AlmanacSelection | null = null
    /** The line the store the award page opens starts Dave's opening with (AwardView.opens.dialog). */
    private awardStoreDialog?: number

    /** The player list changed the current player; the main menu's sign and buttons follow. */
    async refreshProfile(): Promise<void> { await this.mainMenu?.refreshProfile() }
    /** The main menu's sign drops for a player who has just been created. */
    showPlayerSign(): void { this.mainMenu?.showPlayerSign() }

    /** The main menu asks for the create-user dialog itself until its entrance finishes. */
    mainMenuOpened(): boolean {
        return !!this.mainMenu?.node.isValid && this.mainMenu.isOpened
    }

    /** The page shown, which the dialogs opened over it belong to. */
    get pageRoot(): Node | null { return this.page?.root.isValid ? this.page.root : null }

    /** Pages are windows among the others (WindowStack), in its layer. */
    private get layer(): Node { return WindowStack.layer ?? this.node }

    /** The next almanac page opens on this entry (the seed chooser's preview zombies). */
    presetAlmanac(selection: AlmanacSelection): void { this.almanacPreset = { ...selection } }

    async prepare(id: MenuPageId): Promise<PreparedMenuPage> {
        if (id === 'achievements') {
            const page = await this.prepareAchievements()
            await page.root.getComponentInChildren(AchievementScreen)!.refresh()
            page.root.setPosition(0, 0)
            return page
        }
        if (this.retainedPage?.id === id && this.retainedPage.root.isValid) return this.retainedPage
        if (id === 'main') {
            return this.prepareMain()
        }
        if (id === 'splash' || id === 'title') {
            const root = uiNode({ name: 'Startup', parent: this.layer, viewport: true, active: false }).node
            const startup = root.addComponent(StartupScreen)
            startup.onStart = () => { void this.onNavigate('main') }
            try {
                // iOS browsers load images when used, as Debug does: HD packs decode to over 1 GB, past the page's memory limit.
                const preloadAll = !DEBUG && !(sys.isBrowser && sys.os === sys.OS.IOS)
                await startup.initialize(id === 'splash', async progress => {
                    if (preloadAll) await preloadAssets(value => progress(value * 0.95))
                    await waitForPreloadFrame()
                    await this.prepareMain(value => progress(preloadAll ? 0.95 + value * 0.04 : value * 0.9))
                    await waitForPreloadFrame()
                    const achievements = await this.prepareAchievements(true)
                    // Initialize components and render data behind the loading screen once.
                    achievements.root.setSiblingIndex(0)
                    achievements.root.active = true
                    await new Promise<void>(resolve => director.once(Director.EVENT_AFTER_DRAW, resolve))
                    achievements.root.active = false
                    progress(1)
                })
            } catch (error) {
                root.destroy()
                throw error
            }
            return { id, root, enter: () => startup.show() }
        }
        return this.createPage(id)
    }

    /** A page's animations and controls over its backgrounds: its screen, or its buttons. True for an award on paper (a note). */
    private async buildPage(id: MenuPageId, page: (typeof MENU_PAGES)[MenuPageId], root: Node, ui: UI): Promise<boolean> {
        const animations = ui.assets.presentation.screens?.[`pvz:${id}`]
        if (animations) await showScreenAnimations(root, animations.clips)
        const controls = uiNode({
            name: 'Controls', parent: root, position: { x: -400, y: 300 }, anchor: { x: 0, y: 1 },
        }).node
        if (page.heading && id !== 'award') {
            const { key, font, y, color } = page.heading
            ui.label(controls, {
                text: ui.text(key), font, x: 400, y, color: new Color(...color),
                baseline: true, align: 'center',
            })
        }
        const navigateButton = (target: MenuAction, options: UIButtonOptions) => ui.button(controls, {
            ...options, onClick: () => this.onNavigate(target),
        })
        const navigate = (action: MenuAction) => { void this.onNavigate(action) }
        switch (id) {
            case 'minigames': case 'puzzle': case 'survival':
                await showChallengeScreen(controls, ui, id, () => navigate('main'))
                return false
            case 'achievements':
                await controls.addComponent(AchievementScreen).initialize(ui, () => navigate('main'))
                return false
            case 'help':
                navigateButton('main', { skin: 'seed', text: ui.text('MAIN_MENU_BUTTON'), x: 324, y: 520, rightClickTriggers: false })
                return false
            case 'almanac': case 'plants': case 'zombies':
                if (this.almanacPreset) this.almanacSelection = this.almanacPreset
                else if (!this.page || !['almanac', 'plants', 'zombies'].includes(this.page.id)) this.almanacSelection = { plant: 0, zombie: 0 }
                this.almanacPreset = null
                await showAlmanacScreen(controls, ui, id, navigate, this.almanacSelection)
                return false
            case 'store': {
                // Opened from a garden, or over the level (SeedChooserScreen's Store), it goes back to the game; from the
                // award page, on to the next level, with Dave's opening (AwardScreen::StartButtonPressed, StoreScreen::SetupForIntro).
                const fromAward = this.page?.id === 'award'
                const backToGame = !this.page || ['garden', 'mushroom', 'aquarium', 'tree'].includes(this.page.id)
                await controls.addComponent(StoreScreen).initialize(ui, navigate,
                    ui.text(fromAward ? 'STORE_NEXT_LEVEL_BUTTON' : backToGame ? 'STORE_BACK_TO_GAME' : 'STORE_MAIN_MENU_BUTTON'), fromAward ? this.awardStoreDialog : undefined)
                return false
            }
            case 'award': {
                const award = await showAwardScreen(controls, ui)
                this.awardStoreDialog = award.opens?.page === 'store' ? award.opens.dialog : undefined
                const paper = award.kind === 'note'
                navigateButton(award.opens?.page ?? 'nextLevel', {
                    skin: 'seed', text: ui.text(award.opens?.buttonKey ?? 'NEXT_LEVEL_BUTTON'), x: 324, y: paper ? 520 : 500,
                    rightClickTriggers: false,
                })
                // Keeps its margin from the UI area's right edge, like Ultimate's top-right menu button.
                if (award.showMainMenu) ui.button(uiAreaEdge(controls, 'right'), {
                    skin: 'seedSmall', text: ui.text('AWARD_MAIN_MENU_BUTTON'), x: 677, y: 16,
                    rightClickTriggers: false, onClick: () => this.onNavigate('main'),
                })
                // AwardScreen shows the new achievements first; Continue brings the award and its buttons back.
                if (award.achievements.length) {
                    controls.active = false
                    await AwardAchievements.create(root, ui, award.achievements, () => { controls.active = true })
                }
                return paper
            }
            default:
                if (!await showMenuPageControls(controls, ui, id, navigate)) throw new Error(`Menu page has no screen: ${id}`)
                return false
        }
    }

    private async createPage(id: MenuPageId, prewarm = false): Promise<PreparedMenuPage> {
        let paperAward = false
        const page = MENU_PAGES[id]
        const [ui, frames] = await Promise.all([UI.load(), Promise.all(page.backgrounds.map(background => modResources.sprite(background.image)))])
        if (!this.node?.isValid) throw new Error('Menu was destroyed while loading')
        const root = uiNode({
            name: id, parent: this.layer, viewport: true, active: false, graphics: true,
        })
        if (prewarm) {
            // Initialize and draw new components incrementally behind the loading page.
            root.node.setSiblingIndex(0)
            root.node.active = true
        }
        if (page.retainPrevious) root.node.addComponent(BlockInputEvents)
        const draw = () => {
            const { width, height } = root.transform.contentSize
            root.graphics!.clear()
            root.graphics!.fillColor = new Color(0, 0, 0, 255)
            root.graphics!.fillRect(-width / 2, -height / 2, width, height)
        }
        root.node.on(Node.EventType.SIZE_CHANGED, draw)
        draw()
        page.backgrounds.forEach((background, index) => {
            const frame = frames[index]
            uiNode({
                name: background.image, parent: root.node,
                position: { x: (background.x ?? 0) - 400, y: 300 - (background.y ?? 0) },
                anchor: { x: 0, y: 1 },
                size: { width: background.width ?? frame.originalSize.width, height: background.height ?? frame.originalSize.height },
                sprite: { frame, sizeMode: Sprite.SizeMode.CUSTOM, trim: false },
            })
        })
        // A page that fails to build goes, whatever part of it failed.
        try { paperAward = await this.buildPage(id, page, root.node, ui) }
        catch (error) { root.node.destroy(); throw error }
        if (id === 'help' || id === 'award') PageFade.create(root.node, id === 'help' || paperAward ? Color.BLACK : Color.WHITE)
        return {
            id, root: root.node, retainPrevious: page.retainPrevious,
            enter: id === 'help' || paperAward ? () => {
                MusicSystem.stop()
                void SoundSystem.play(SoundEffect.Paper)
            } : undefined,
        }
    }

    /** Over once the page shown last has done what it does as it comes up (PreparedMenuPage.enter). */
    entered: Promise<void> = Promise.resolve()

    /** `music`: the page plays its own tune; not over a paused level, whose music waits with it. */
    async show(page: PreparedMenuPage, animate?: (previous: Node, next: Node) => Promise<void>, music = true): Promise<void> {
        page.root.active = true
        // The page opens on top of the windows, with its keys.
        WindowStack.open(page.root, { onKeyDown: event => this.onPageKey(page.id, event) })
        const tune = MENU_PAGES[page.id].music
        if (tune && music) void MusicSystem.playTune(tune)
        this.entered = Promise.resolve(page.enter?.())
        if (animate && this.page?.root.isValid && this.page.root !== page.root) await animate(this.page.root, page.root)
        if (this.node?.isValid) this.replacePage(page)
    }

    hide(): void {
        this.destroyPage(this.page)
        if (this.retainedPage !== this.page) this.destroyPage(this.retainedPage)
        if (this.mainMenu?.node.isValid) this.destroyPage({ id: 'main', root: this.mainMenu.node })
        this.page = this.retainedPage = null
        this.node.active = false
    }

    private replacePage(page: PreparedMenuPage): void {
        const previous = this.page
        if (this.retainedPage?.root === page.root) this.retainedPage = null
        else if (page.retainPrevious) this.retainedPage ??= previous
        else {
            if (this.retainedPage !== previous) this.destroyPage(this.retainedPage)
            this.retainedPage = null
        }
        if (previous?.root !== page.root && previous !== this.retainedPage) this.destroyPage(previous)
        if (this.retainedPage?.root.isValid) this.retainedPage.root.active = true
        page.root.active = true
        this.page = page
    }

    private destroyPage(page: PreparedMenuPage | null): void {
        if (!page?.root.isValid) return
        if (this.mainMenu?.node === page.root) {
            this.mainMenu = null
            this.mainPreparation = null
        }
        page.root.active = false
        if (page.id !== 'achievements') page.root.destroy()
    }

    private prepareAchievements(prewarm = false): Promise<PreparedMenuPage> {
        return this.achievementPreparation ??= this.createPage('achievements', prewarm).catch(error => {
            this.achievementPreparation = null
            throw error
        })
    }

    private prepareMain(onProgress: (progress: number) => void = () => {}): Promise<PreparedMenuPage> {
        if (this.mainMenu?.node.isValid && !this.mainPreparation) {
            onProgress(1)
            return Promise.resolve({ id: 'main', root: this.mainMenu.node, enter: () => this.mainMenu!.show() })
        }
        return this.mainPreparation ??= this.createMain(onProgress).catch(error => {
            this.mainPreparation = null
            throw error
        })
    }

    private async createMain(onProgress: (progress: number) => void): Promise<PreparedMenuPage> {
        const root = uiNode({ name: 'MainMenu', parent: this.layer, viewport: true, active: false }).node
        const menu = root.addComponent(MainMenuScreen)
        this.mainMenu = menu
        menu.onNavigate = action => this.onNavigate(action)
        menu.onOpenDialog = id => this.onOpenDialog(id)
        try {
            // UI loading installs Mod wrappers; resolve initialize only after that finishes.
            const ui = await UI.load()
            await menu.initialize(ui, onProgress)
            if (!this.node?.isValid || !root.isValid) throw new Error('Menu was destroyed while loading')
        } catch (error) {
            if (this.mainMenu === menu) this.mainMenu = null
            root.destroy()
            throw error
        }
        return { id: 'main', root, enter: () => menu.show() }
    }
}
