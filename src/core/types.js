// @ts-check

/**
 * @typedef {Object} SessionInfo
 * @property {number} pid
 * @property {string} sessionId
 * @property {string} cwd
 * @property {number} startedAt
 * @property {string} [procStart]
 * @property {string} version
 * @property {number} [peerProtocol]
 * @property {string} kind
 * @property {string} [entrypoint]
 * @property {string} name
 * @property {string} [nameSource]
 * @property {"busy"|"idle"|"waiting"|"error"|string} status
 * @property {string} [waitingFor]
 * @property {number} updatedAt
 * @property {number} statusUpdatedAt
 * @property {boolean} [alive]
 */

/**
 * @typedef {"Working"|"Waiting"|"Waiting(permission)"|"Error"|"Stale"} DisplayState
 */

/**
 * @typedef {Object} ParsedEntry
 * @property {string} type
 * @property {string} [uuid]
 * @property {boolean} [isSidechain]
 * @property {boolean} [isMeta]
 * @property {string} [timestamp]
 * @property {string} [cwd]
 * @property {string} [sessionId]
 * @property {string} [lastPrompt]
 * @property {string} [gitBranch]
 * @property {{ model?: string, role?: string, content?: Array<any>, stop_reason?: string, usage?: Usage }} [message]
 */

/**
 * @typedef {Object} Usage
 * @property {number} [input_tokens]
 * @property {number} [output_tokens]
 * @property {number} [cache_creation_input_tokens]
 * @property {number} [cache_read_input_tokens]
 */

/**
 * @typedef {Object} WindowConfig
 * @property {number} opacity
 * @property {boolean} cornerSnap
 * @property {{ x: number|null, y: number|null, w: number, h: number, displayId: number|null }} bounds
 */

/**
 * @typedef {Object} NotifyConfig
 * @property {boolean} soundOnDone
 * @property {boolean} soundOnError
 * @property {string} quietHours
 */

/**
 * @typedef {Object} DisplayConfig
 * @property {boolean} showContext
 * @property {boolean} showModel
 * @property {boolean} showProject
 * @property {boolean} dirBadge
 * @property {number} maxOutputChars
 */

/**
 * @typedef {Object} PollConfig
 * @property {number} intervalMs
 * @property {number} reconcileMs
 */

/**
 * @typedef {Object} Config
 * @property {WindowConfig} window
 * @property {NotifyConfig} notify
 * @property {DisplayConfig} display
 * @property {PollConfig} poll
 */

/**
 * 单张任务卡片（多任务展示时每个存活 CC 会话一张）。
 * @typedef {Object} Card
 * @property {string} sessionId
 * @property {number} pid
 * @property {import('./types').DisplayState} state
 * @property {string} accent
 * @property {string} project
 * @property {string} dirColor
 * @property {string} dirTextColor
 * @property {string|null} dirLabel
 * @property {string} [branch]
 * @property {string} task
 * @property {string} [firstTask]
 * @property {string} model
 * @property {{ name: string, icon: string, verb: string, detail: string } | null} tool
 * @property {number} elapsedMs
 * @property {{ tokens: number, rounds: number, tools: number }} activity
 * @property {string} lastOutput
 * @property {string} [hostName]
 */

/**
 * tick 下发给 renderer 的多卡负载。
 * @typedef {Object} DisplayStatePayload
 * @property {Card[]} cards
 * @property {boolean} hasSession
 * @property {boolean} showContext
 * @property {boolean} showModel
 * @property {boolean} showProject
 * @property {boolean} dirBadge
 */
