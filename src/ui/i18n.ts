import { useSyncExternalStore } from 'react';

/**
 * Languages for the screens a new visitor meets before a career: the landing screen and the
 * predictions.
 *
 * Brazil is the game's second largest audience and Spanish speaking countries follow, and none of
 * them were greeted in their own language. This is the first part of that, and deliberately only a
 * part: the career itself (thousands of lines of generated commentary, news and messages) is still
 * English, and the landing screen says so in the visitor's language rather than letting them find
 * out three screens in.
 *
 * The language is the one the visitor chose, else the one a link asked for (?lang=pt), else the
 * browser's, else English.
 */

export type Locale = 'en' | 'pt' | 'es';
export const LOCALES: { key: Locale; label: string }[] = [
  { key: 'en', label: 'English' },
  { key: 'pt', label: 'Português' },
  { key: 'es', label: 'Español' },
];

const en = {
  tagline: 'Free MMA career and management simulator',
  'landing.yours': 'Your careers and worlds.',
  'landing.card': 'Every fight on the card, predicted.',
  'landing.title': 'Take a fighter from the first offer to the belt.',
  'landing.pitch':
    'A full MMA career in your browser. Accept or turn down fights, plan every training camp, make weight, pick a game plan and watch the fight unfold round by round. Free, no account, and your careers stay on your device.',
  'landing.english': '',
  'landing.start': 'Start a career',
  'landing.import': 'Import a Career',
  'landing.browse': 'Browse the fighters',
  'landing.p1.title': 'Fighter career',
  'landing.p1.body': 'Play a real fighter or create your own. Start at sixteen on a regional circuit, win the local belt and earn the call up to {promotion}, or begin on the main roster.',
  'landing.p2.title': 'Coach and gym',
  'landing.p2.body': 'Run a gym instead: recruit fighters, hire staff, advise on fights and contracts, and keep the money in order.',
  'landing.p3.title': 'A living world',
  'landing.p3.body': 'More than 600 real fighters across eleven divisions, with rankings, title pictures, rivalries, injuries and retirements that keep moving for decades.',
  back: 'Back',
  loading: 'Loading.',
  'pred.title': 'Predictions',
  'pred.sub': "The real upcoming cards, called by {game}'s ratings",
  'pred.none': 'No upcoming card has been announced with enough bouts to predict yet.',
  'pred.division': 'Division',
  'pred.fighter': 'Fighter',
  'pred.against': 'Against',
  'pred.wins': 'Wins',
  'pred.likely': 'Most likely result',
  'pred.judges': 'Goes to the judges',
  'pred.rounds': '{n} rounds',
  'pred.titleFight': 'title',
  'pred.by': '{name} by {method}',
  'pred.notPredicted': 'Not predicted: one of the two is not in the roster yet',
  'pred.how': 'How each fighter wins',
  'pred.byKo': 'By KO/TKO',
  'pred.bySub': 'By submission',
  'pred.byDec': 'By decision',
  'method.ko': 'KO/TKO',
  'method.sub': 'submission',
  'method.dec': 'decision',
  'pred.made': 'How these are made',
  'pred.made1':
    "Who wins comes from the gap between the two fighters' ratings in {game}, their ages and how long each has been out, turned into a chance by a curve fitted to real results. How it ends comes from the two fighters' real records: how each one's wins and the other's losses have ended, set against what is usual in the weight class.",
  'pred.made2':
    'Checked against {fights} real fights from {from} to {to}, each one called with ratings made before it was fought, the pick won {accuracy} of the time. Nobody calls this sport much better than two fights in three, so expect the pick to be wrong about that often.',
  'pred.market.level':
    'On the {fights} of those fights that had closing betting odds on record, the favourite in the odds won {odds} and this model\'s pick won {model}. Over this many fights that gap is within chance, so the fair reading is that the two are level, not that this beats the line.',
  'pred.market.ahead':
    'On the {fights} of those fights that had closing betting odds on record, the favourite in the odds won {odds} and this model\'s pick won {model}, a gap wider than chance usually gives on this many fights.',
  'pred.market.behind':
    'On the {fights} of those fights that had closing betting odds on record, the favourite in the odds won {odds} and this model\'s pick won {model}. The betting line was the better forecast.',
  'pred.past': 'How the published picks went',
  'pred.past.sum': 'Across the {cards} cards fought since these predictions were first published, the pick won {right} of {total} fights. Each card is marked against what was published before it was fought.',
  'pred.past.date': 'Date',
  'pred.past.card': 'Card',
  'pred.past.right': 'Picks right',
  'pred.past.of': '{right} of {total}',
  'pred.made3':
    "Ratings are this game's own model values as of {date}, not measurements of a real person. Bouts are as announced on that date and can change. This is a game's opinion, not a betting line and not advice.",
};

export type StringKey = keyof typeof en;

const pt: Record<StringKey, string> = {
  tagline: 'Simulador gratuito de carreira e gestão de MMA',
  'landing.yours': 'Suas carreiras e mundos.',
  'landing.card': 'Todas as lutas do card, com previsão.',
  'landing.title': 'Leve um lutador da primeira oferta até o cinturão.',
  'landing.pitch':
    'Uma carreira completa de MMA no seu navegador. Aceite ou recuse lutas, planeje cada camp de treino, bata o peso, escolha a estratégia e acompanhe a luta round a round. Grátis, sem conta, e suas carreiras ficam no seu aparelho.',
  'landing.english': 'Por enquanto, o jogo em si está em inglês.',
  'landing.start': 'Começar uma carreira',
  'landing.import': 'Importar uma carreira',
  'landing.browse': 'Ver os lutadores',
  'landing.p1.title': 'Carreira de lutador',
  'landing.p1.body': 'Jogue com um lutador real ou crie o seu. Comece aos dezesseis em um circuito regional, conquiste o cinturão local e ganhe a convocação para o {promotion}, ou comece direto no plantel principal.',
  'landing.p2.title': 'Treinador e academia',
  'landing.p2.body': 'Ou comande uma academia: recrute lutadores, contrate equipe, aconselhe sobre lutas e contratos e mantenha as contas em ordem.',
  'landing.p3.title': 'Um mundo vivo',
  'landing.p3.body': 'Mais de 600 lutadores reais em onze categorias, com rankings, disputas de cinturão, rivalidades, lesões e aposentadorias que seguem em movimento por décadas.',
  back: 'Voltar',
  loading: 'Carregando.',
  'pred.title': 'Previsões',
  'pred.sub': 'Os próximos cards reais, segundo as avaliações do {game}',
  'pred.none': 'Nenhum card futuro foi anunciado com lutas suficientes para prever.',
  'pred.division': 'Categoria',
  'pred.fighter': 'Lutador',
  'pred.against': 'Contra',
  'pred.wins': 'Vence',
  'pred.likely': 'Resultado mais provável',
  'pred.judges': 'Vai para os juízes',
  'pred.rounds': '{n} rounds',
  'pred.titleFight': 'cinturão',
  'pred.by': '{name} por {method}',
  'pred.notPredicted': 'Sem previsão: um dos dois ainda não está no plantel',
  'pred.how': 'Como cada lutador vence',
  'pred.byKo': 'Por nocaute',
  'pred.bySub': 'Por finalização',
  'pred.byDec': 'Por decisão',
  'method.ko': 'nocaute',
  'method.sub': 'finalização',
  'method.dec': 'decisão',
  'pred.made': 'Como isto é feito',
  'pred.made1':
    'Quem vence vem da diferença entre as avaliações dos dois lutadores no {game}, da idade de cada um e de quanto tempo cada um está parado, transformada em chance por uma curva ajustada a resultados reais. Como a luta termina vem do histórico real dos dois lutadores: como terminaram as vitórias de um e as derrotas do outro, comparado com o que é habitual na categoria.',
  'pred.made2':
    'Conferido em {fights} lutas reais de {from} a {to}, cada uma prevista com avaliações feitas antes da luta, o palpite acertou {accuracy} das vezes. Ninguém acerta este esporte muito além de duas lutas em cada três, então espere que o palpite erre mais ou menos nessa proporção.',
  'pred.market.level':
    'Nas {fights} dessas lutas que tinham cotações de fechamento registradas, o favorito das cotações venceu {odds} e o palpite deste modelo venceu {model}. Em tão poucas lutas essa diferença está dentro do acaso, então a leitura justa é que os dois estão empatados, não que isto supera as cotações.',
  'pred.market.ahead':
    'Nas {fights} dessas lutas que tinham cotações de fechamento registradas, o favorito das cotações venceu {odds} e o palpite deste modelo venceu {model}, uma diferença maior do que o acaso costuma dar em tantas lutas.',
  'pred.market.behind':
    'Nas {fights} dessas lutas que tinham cotações de fechamento registradas, o favorito das cotações venceu {odds} e o palpite deste modelo venceu {model}. As cotações foram a melhor previsão.',
  'pred.past': 'Como foram os palpites publicados',
  'pred.past.sum': 'Nos {cards} cards disputados desde que estas previsões começaram a ser publicadas, o palpite acertou {right} de {total} lutas. Cada card é conferido com o que foi publicado antes das lutas.',
  'pred.past.date': 'Data',
  'pred.past.card': 'Card',
  'pred.past.right': 'Palpites certos',
  'pred.past.of': '{right} de {total}',
  'pred.made3':
    'As avaliações são valores do modelo do próprio jogo em {date}, não medidas de uma pessoa real. As lutas são as anunciadas nessa data e podem mudar. Isto é a opinião de um jogo, não uma cotação de apostas nem uma recomendação.',
};

const es: Record<StringKey, string> = {
  tagline: 'Simulador gratuito de carrera y gestión de MMA',
  'landing.yours': 'Tus carreras y mundos.',
  'landing.card': 'Todas las peleas de la cartelera, con pronóstico.',
  'landing.title': 'Lleva a un peleador de la primera oferta al cinturón.',
  'landing.pitch':
    'Una carrera completa de MMA en tu navegador. Acepta o rechaza peleas, planifica cada campamento, da el peso, elige el plan de pelea y mira el combate asalto por asalto. Gratis, sin cuenta, y tus carreras se quedan en tu dispositivo.',
  'landing.english': 'Por ahora, el juego en sí está en inglés.',
  'landing.start': 'Empezar una carrera',
  'landing.import': 'Importar una carrera',
  'landing.browse': 'Ver los peleadores',
  'landing.p1.title': 'Carrera de peleador',
  'landing.p1.body': 'Juega con un peleador real o crea el tuyo. Empieza a los dieciséis en un circuito regional, gana el cinturón local y consigue el llamado a {promotion}, o empieza en el plantel principal.',
  'landing.p2.title': 'Entrenador y gimnasio',
  'landing.p2.body': 'O dirige un gimnasio: ficha peleadores, contrata personal, aconseja sobre peleas y contratos y mantén las cuentas en orden.',
  'landing.p3.title': 'Un mundo vivo',
  'landing.p3.body': 'Más de 600 peleadores reales en once divisiones, con rankings, disputas de título, rivalidades, lesiones y retiros que siguen en movimiento durante décadas.',
  back: 'Volver',
  loading: 'Cargando.',
  'pred.title': 'Pronósticos',
  'pred.sub': 'Las próximas carteleras reales, según las valoraciones de {game}',
  'pred.none': 'Todavía no se ha anunciado ninguna cartelera con suficientes peleas para pronosticar.',
  'pred.division': 'División',
  'pred.fighter': 'Peleador',
  'pred.against': 'Contra',
  'pred.wins': 'Gana',
  'pred.likely': 'Resultado más probable',
  'pred.judges': 'Llega a los jueces',
  'pred.rounds': '{n} asaltos',
  'pred.titleFight': 'título',
  'pred.by': '{name} por {method}',
  'pred.notPredicted': 'Sin pronóstico: uno de los dos aún no está en el plantel',
  'pred.how': 'Cómo gana cada peleador',
  'pred.byKo': 'Por nocaut',
  'pred.bySub': 'Por sumisión',
  'pred.byDec': 'Por decisión',
  'method.ko': 'nocaut',
  'method.sub': 'sumisión',
  'method.dec': 'decisión',
  'pred.made': 'Cómo se hacen',
  'pred.made1':
    'Quién gana sale de la diferencia entre las valoraciones de los dos peleadores en {game}, de la edad de cada uno y de cuánto tiempo lleva sin pelear, convertida en probabilidad por una curva ajustada a resultados reales. Cómo termina sale del historial real de los dos peleadores: cómo terminaron las victorias de uno y las derrotas del otro, comparado con lo habitual en la división.',
  'pred.made2':
    'Comprobado con {fights} peleas reales del {from} al {to}, cada una pronosticada con valoraciones hechas antes de la pelea, el pronóstico acertó el {accuracy} de las veces. Nadie acierta este deporte mucho más allá de dos peleas de cada tres, así que espera que el pronóstico falle más o menos en esa proporción.',
  'pred.market.level':
    'En las {fights} de esas peleas que tenían cuotas de cierre registradas, el favorito de las cuotas ganó el {odds} y el pronóstico de este modelo acertó el {model}. Con tan pocas peleas esa diferencia entra dentro del azar, así que la lectura justa es que los dos están a la par, no que esto supere a las cuotas.',
  'pred.market.ahead':
    'En las {fights} de esas peleas que tenían cuotas de cierre registradas, el favorito de las cuotas ganó el {odds} y el pronóstico de este modelo acertó el {model}, una diferencia mayor de la que suele dar el azar con tantas peleas.',
  'pred.market.behind':
    'En las {fights} de esas peleas que tenían cuotas de cierre registradas, el favorito de las cuotas ganó el {odds} y el pronóstico de este modelo acertó el {model}. Las cuotas fueron el mejor pronóstico.',
  'pred.past': 'Cómo salieron los pronósticos publicados',
  'pred.past.sum': 'En las {cards} carteleras disputadas desde que se publican estos pronósticos, el pronóstico acertó {right} de {total} peleas. Cada cartelera se compara con lo publicado antes de las peleas.',
  'pred.past.date': 'Fecha',
  'pred.past.card': 'Cartelera',
  'pred.past.right': 'Aciertos',
  'pred.past.of': '{right} de {total}',
  'pred.made3':
    'Las valoraciones son valores del modelo del propio juego al {date}, no mediciones de una persona real. Las peleas son las anunciadas en esa fecha y pueden cambiar. Esto es la opinión de un juego, no una cuota de apuestas ni un consejo.',
};

const STRINGS: Record<Locale, Record<StringKey, string>> = { en, pt, es };
const KEY = 'mmagm-locale';
const isLocale = (v: unknown): v is Locale => v === 'en' || v === 'pt' || v === 'es';

/** The language for a browser language tag such as "pt-BR". */
export function localeForTag(tag: string | null | undefined): Locale {
  const two = (tag ?? '').toLowerCase().slice(0, 2);
  return two === 'pt' ? 'pt' : two === 'es' ? 'es' : 'en';
}

function initialLocale(): Locale {
  try {
    const asked = new URLSearchParams(window.location.search).get('lang');
    if (isLocale(asked)) {
      window.localStorage.setItem(KEY, asked);
      return asked;
    }
    const saved = window.localStorage.getItem(KEY);
    if (isLocale(saved)) return saved;
    return localeForTag(window.navigator.language);
  } catch {
    return 'en';
  }
}

let current: Locale | null = null;
const listeners = new Set<() => void>();
const getLocale = (): Locale => (current ??= typeof window === 'undefined' ? 'en' : initialLocale());

export function setLocale(next: Locale): void {
  current = next;
  try {
    window.localStorage.setItem(KEY, next);
  } catch {
    // A browser with storage switched off still changes language for this visit.
  }
  for (const l of listeners) l();
}

/** Fills {name} placeholders. A string missing in a language falls back to English. */
export function translate(locale: Locale, key: StringKey, vars: Record<string, string | number> = {}): string {
  const text = STRINGS[locale][key] || en[key];
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`));
}

/** The current language and a translator bound to it. The component re-renders when it changes. */
export function useI18n(): { locale: Locale; t: (key: StringKey, vars?: Record<string, string | number>) => string } {
  const locale = useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    getLocale,
    () => 'en' as Locale
  );
  return { locale, t: (key, vars) => translate(locale, key, vars) };
}

/** The tag to format dates and numbers with. */
export const DATE_TAG: Record<Locale, string> = { en: 'en-US', pt: 'pt-BR', es: 'es' };
