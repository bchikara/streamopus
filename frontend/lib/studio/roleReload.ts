/**
 * Set just before the studio reloads itself into a new role
 * (components/studio/roles/RoleChangeWatcher.tsx), so the "Leave the
 * studio?" question does not stop a reload the person did not ask for.
 */
let reloading = false;

export const markRoleReload = (): void => { reloading = true; };
export const isRoleReload = (): boolean => reloading;
