// The Mindbody importer's saved connection, shared by its screens. The
// password never comes back to the browser (mindbody-connection.get.ts): the
// import runs on the server as an import job (server/utils/mindbodyImportJob.ts),
// watched through useImportJob('mindbody').

export interface MindbodyConnectionInfo { siteId: string | null; siteName: string | null; username: string | null; hasPassword: boolean; configured: boolean }

const connection = ref<MindbodyConnectionInfo | null>(null)

export function useMindbodyConnection() {
  return connection
}

export async function loadMindbodyConnection(force = false) {
  if (connection.value && !force) return connection.value
  connection.value = await useStaffFetch<MindbodyConnectionInfo>('/api/import/mindbody-connection').catch(() => null)
  return connection.value
}

export const mindbodyConnected = (c: MindbodyConnectionInfo | null) => Boolean(c?.siteId && c.username && c.hasPassword)
