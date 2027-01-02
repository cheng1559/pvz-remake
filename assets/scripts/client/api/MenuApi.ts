import type { MenuEndpoints, MenuMethod, MenuRequest, MenuSettings, MenuTransport } from '@/shared/menu'

export class MenuApi {
    private readonly purseListeners = new Set<() => void>()

    constructor(private readonly transport: MenuTransport) {}

    /** Called after a level or the debug CLI changes the purse, so open screens (the store) can re-read it. */
    onPurseChanged(listener: () => void): () => void {
        this.purseListeners.add(listener)
        return () => { this.purseListeners.delete(listener) }
    }

    private async changePurse<T>(request: Promise<T>): Promise<T> {
        const result = await request
        for (const listener of [...this.purseListeners]) listener()
        return result
    }

    private request<K extends MenuMethod>(method: K, args: MenuEndpoints[K]['args']): Promise<MenuEndpoints[K]['result']> {
        return this.transport({ method, args } as MenuRequest) as Promise<MenuEndpoints[K]['result']>
    }

    getCurrentUser() { return this.request('getCurrentUser', {}) }
    listUsers() { return this.request('listUsers', {}) }
    createUser(name: string) { return this.request('createUser', { name }) }
    renameUser(id: number, name: string) { return this.request('renameUser', { id, name }) }
    selectUser(id: number) { return this.request('selectUser', { id }) }
    deleteUser(id: number) { return this.request('deleteUser', { id }) }
    getStore() { return this.request('getStore', {}) }
    purchase(userId: number, itemId: string, expectedCost: number) { return this.request('purchase', { userId, itemId, expectedCost }) }
    getSettings() { return this.request('getSettings', {}) }
    updateSettings(patch: Partial<Omit<MenuSettings, 'version'>>) { return this.request('updateSettings', { patch }) }
    getChallenges(page: MenuEndpoints['getChallenges']['args']['page']) { return this.request('getChallenges', { page }) }
    /** `cheatSeeds`: `/cheatseed` stands on, which opens the whole almanac. */
    getAlmanac(cheatSeeds = false) { return this.request('getAlmanac', cheatSeeds ? { cheatSeeds } : {}) }
    getAchievements() { return this.request('getAchievements', {}) }
    earnAchievement(id: string, shown: boolean) { return this.request('earnAchievement', { id, shown }) }
    resetAchievements(id?: string) { return this.request('resetAchievements', id === undefined ? {} : { id }) }
    getAdventure() { return this.request('getAdventure', {}) }
    completeLevel() { return this.request('completeLevel', {}) }
    getAward() { return this.request('getAward', {}) }
    getPurse() { return this.request('getPurse', {}) }
    setCoins(coins: number) { return this.changePurse(this.request('setCoins', { coins })) }
    recordPacketUpgradeOffer(accepted: boolean, coins: number) { return this.changePurse(this.request('recordPacketUpgradeOffer', { accepted, coins })) }
    unlockMode(mode: MenuEndpoints['unlockMode']['args']['mode']) { return this.request('unlockMode', { mode }) }
    usePurchase(item: string) { return this.changePurse(this.request('usePurchase', { item })) }
}

let transport: MenuTransport | undefined
export function configureMenuApi(value: MenuTransport): void { transport = value }
export const menuApi = new MenuApi(request => {
    if (!transport) return Promise.reject(new Error('Menu API is not connected'))
    return transport(request)
})
