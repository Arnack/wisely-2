import type { AppLocale } from "@/lib/i18n"
import type board from "../messages/en/board.json"
import type booking from "../messages/en/booking.json"
import type call from "../messages/en/call.json"
import type common from "../messages/en/common.json"
import type exercise from "../messages/en/exercise.json"
import type guest from "../messages/en/guest.json"
import type homework from "../messages/en/homework.json"
import type nav from "../messages/en/nav.json"
import type schedule from "../messages/en/schedule.json"
import type card from "../messages/en/card.json"
import type offer from "../messages/en/offer.json"
import type clients from "../messages/en/clients.json"
import type builder from "../messages/en/builder.json"
import type profile from "../messages/en/profile.json"
import type setup from "../messages/en/setup.json"
import type money from "../messages/en/money.json"
import type directory from "../messages/en/directory.json"
import type chat from "../messages/en/chat.json"
import type pay from "../messages/en/pay.json"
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
      nav: typeof nav
      schedule: typeof schedule
      card: typeof card
      offer: typeof offer
      clients: typeof clients
      builder: typeof builder
      profile: typeof profile
      setup: typeof setup
      money: typeof money
      directory: typeof directory
      chat: typeof chat
      pay: typeof pay
    }
  }
}
