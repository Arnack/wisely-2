/**
 * Reminders of a confirmed session: an email to both people a day before and
 * an hour before.
 *
 * Off until someone has seen a real email from this site arrive. With it off,
 * nothing is claimed and nothing is sent, whatever calls the reminders route
 * and whether or not the mail provider's key is set. That way the key being
 * added does not, by itself, start emails nobody has looked at.
 */
export const REMINDERS_ON = false

/**
 * Who gets reminders. false: every expert's sessions, while it is new.
 * true: only sessions of an expert on Pro (the claim in the database has to
 * check the plan before this is switched).
 */
export const REMINDERS_NEED_PRO = false
