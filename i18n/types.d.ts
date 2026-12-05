import type { AppLocale } from "@/lib/i18n"
import type board from "../messages/en/board.json"
import type booking from "../messages/en/booking.json"
import type call from "../messages/en/call.json"
import type common from "../messages/en/common.json"
import type exercise from "../messages/en/exercise.json"
import type guest from "../messages/en/guest.json"
import type homework from "../messages/en/homework.json"
import type auth from "../messages/en/auth.json"
import type email from "../messages/en/email.json"
import type hero from "../messages/en/hero.json"
import type landing from "../messages/en/landing.json"
import type lobby from "../messages/en/lobby.json"
import type site from "../messages/en/site.json"

// Message keys are checked against the English files: a key that does not exist does not compile.
declare module "next-intl" {
  interface AppConfig {
    Locale: AppLocale
    Messages: {
      common: typeof common
      booking: typeof booking
      guest: typeof guest
      lobby: typeof lobby
      call: typeof call
      board: typeof board
      exercise: typeof exercise
      homework: typeof homework
      site: typeof site
      landing: typeof landing
      hero: typeof hero
      auth: typeof auth
      email: typeof email
    }
  }
}
