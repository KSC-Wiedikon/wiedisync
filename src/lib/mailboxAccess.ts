/**
 * Who has at least one mailbox on /admin/mailbox: sport and club admins, the board and
 * the treasurer. Which ones is the server's call (mailboxAccountAllowed in
 * kscw-endpoints/src/scheduling-mailbox.js), so widen the two together.
 */
export const canOpenMailbox = (a: { isAdmin: boolean; isVorstand: boolean; isFinance: boolean }): boolean =>
  a.isAdmin || a.isVorstand || a.isFinance
