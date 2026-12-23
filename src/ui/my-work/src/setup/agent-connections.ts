/** Finish Setup tools: the local agents the installer set up on this computer. */
export interface SetupTool {
  id: string
  name: string
  /** Already configured by the install step; shown as connected in Finish Setup. */
  installed?: boolean
}

/** Fallback list when an installer reports no selectable agents yet. */
export const SETUP_TOOLS: SetupTool[] = [
  { id: 'claude-code', name: 'Claude Code' },
  { id: 'codex', name: 'Codex CLI' },
]
