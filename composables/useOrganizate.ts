// The Organízate importer's saved connection, shared by its screens. The
// password never comes back to the browser (organizate-connection.get.ts): the
// import runs on the server as an import job
// (server/utils/organizateImportJob.ts), watched through
// useImportJob('organizate').

export interface OrganizateConnectionInfo { centre: string | null; username: string | null; hasPassword: boolean }

const connection = ref<OrganizateConnectionInfo | null>(null)

export function useOrganizateConnection() {
  return connection
}

export async function loadOrganizateConnection(force = false) {
  if (connection.value && !force) return connection.value
  connection.value = await useStaffFetch<OrganizateConnectionInfo>('/api/import/organizate-connection').catch(() => null)
  return connection.value
}

export const organizateConnected = (c: OrganizateConnectionInfo | null) => Boolean(c?.centre && c.username && c.hasPassword)
