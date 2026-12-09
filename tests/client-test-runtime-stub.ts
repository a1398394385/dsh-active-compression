export const allowAllAccess = {
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
}

export function contextMenuHook() {
  return () => ({})
}
