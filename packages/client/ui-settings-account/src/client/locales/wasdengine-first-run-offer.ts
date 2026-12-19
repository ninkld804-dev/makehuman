/**
 * WASD Engine's copy for the Pro offer that a Free account sees the first time its game runs (fork-owned;
 * `wasdengine/FORK.md` lists the fork changes), which upstream's `settings.account` dictionaries do not have: that the
 * game runs and what Pro gives it, followed by the offer's terms. `{terms}` is the offer's terms, such as "Free for 14
 * days, then $10 a month. Cancel anytime."
 */

/** English messages; every language has the same keys. */
const en = {
  firstRunOffer: 'Your game is running! Pro gives it full-quality music, sound effects, voices, and art. {terms}',
}

/** Keys of the first-run offer's messages. */
export type WasdengineFirstRunOfferKey = keyof typeof en
type Messages = Readonly<Record<WasdengineFirstRunOfferKey, string>>

/** The first-run offer's messages, by language; English covers a language without its own. */
export const WASDENGINE_FIRST_RUN_OFFER_MESSAGES: { readonly en: Messages; readonly [language: string]: Messages | undefined } = {
  en,
  zh: {
    firstRunOffer: '你的游戏运行起来了！升级到 Pro，为它打造高品质的音乐、音效、配音和美术。{terms}',
  },
  ja: {
    firstRunOffer: 'ゲームが動きました！Pro なら、ゲームに高品質な音楽、効果音、ボイス、アートを加えられます。{terms}',
  },
  es: {
    firstRunOffer: '¡Tu juego ya funciona! Con Pro, dale música, efectos de sonido, voces y arte de máxima calidad. {terms}',
  },
  fr: {
    firstRunOffer: 'Votre jeu tourne ! Avec Pro, offrez-lui une musique, des effets sonores, des voix et des visuels de qualité optimale. {terms}',
  },
  de: {
    firstRunOffer: 'Ihr Spiel läuft! Mit Pro geben Sie ihm Musik, Soundeffekte, Stimmen und Grafiken in voller Qualität. {terms}',
  },
  ru: {
    firstRunOffer: 'Ваша игра запущена! С Pro в неё можно добавить музыку, звуковые эффекты, озвучку и графику высокого качества. {terms}',
  },
  pt: {
    firstRunOffer: 'Seu jogo está rodando! Com o Pro, dê a ele música, efeitos sonoros, vozes e arte com qualidade máxima. {terms}',
  },
}
