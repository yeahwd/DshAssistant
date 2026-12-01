/** Workplace-independent consumer account model settings. */
import { AccountRouteConfig } from '@deepseek-ai/dsh-llm-deepseek'

/** Settings accepted by the public account model provider. */
export type Config = AccountRouteConfig
/** Loader schema for the account provider. */
export const Config = AccountRouteConfig
export { plainAccountOptions, resolveAccountOptions } from '@deepseek-ai/dsh-llm-deepseek'
export type { AccountOptions, ResolvedAccountOptions } from '@deepseek-ai/dsh-llm-deepseek'
