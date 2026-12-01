/** Host entry for the browser-only office home. */

/** Activate the package; browser contributions load through its client manifest. */
export function apply(): void {}

/** Display-only membership from the signed-in workplace. */
export interface OfficeMember {
  readonly user: string
  readonly org: string
  readonly company: string
  readonly role: 'admin' | 'member'
}

/** Main-frame subscription to the verified member; includes the initial snapshot. */
export interface OfficeMemberBridge {
  /** @param listener Receives changes, or null after verification is lost. @returns Subscription disposer. */
  watch(listener: (member: OfficeMember | null) => void): () => void
}
