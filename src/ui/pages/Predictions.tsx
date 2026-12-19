import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DIVISION_BY_ID } from '@core/config/divisions';
import { GAME_NAME } from '@core/config/branding';
import { likeliest, loadCards, type CardBout, type CardsFile, type SimulatedCard } from '@core/data/cards';
import { isNativeApp } from '../native';
import { DataTable, Panel, Tabs, type Column } from '../components';
import { DATE_TAG, LOCALES, setLocale, useI18n, type Locale, type StringKey } from '../i18n';

/**
 * Predictions for the real upcoming cards.
 *
 * This sits beside the game rather than inside a career: it needs no save, changes nothing, and is
 * about real fights rather than the player's world. It is built from the same parts as every other
 * screen so that it reads as one more page of the game.
 *
 * Who wins comes from the prediction model, which is scored on real results. How a fight ends
 * comes from the game's fight engine. tools/build-cards.ts does both and writes the file read here.
 */

const METHOD_KEY = { ko: 'method.ko', sub: 'method.sub', dec: 'method.dec' } as const;
/** A date written the way the reader's language writes it. */
const dateIn = (locale: Locale, iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(DATE_TAG[locale], { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** A real fighter has a public page on the website. The phone app does not carry those pages. */
function FighterName({ id, name }: { id: string | null; name: string }) {
  if (!id || isNativeApp()) return <>{name}</>;
  return <a href={`/fighters/${id.replace(/^ufc-/, '')}`}>{name}</a>;
}

interface CornerRow {
  key: string;
  bout: CardBout;
  id: string | null;
  name: string;
  opponent: string;
  win: number;
  ko: number;
  sub: number;
  dec: number;
}

function cornerRows(card: SimulatedCard): CornerRow[] {
  return card.bouts.flatMap((bout, i) => {
    const p = bout.prediction;
    if (!p) return [];
    return [
      { key: `${i}a`, bout, id: bout.aId, name: bout.aName, opponent: bout.bName, ...p.a },
      { key: `${i}b`, bout, id: bout.bId, name: bout.bName, opponent: bout.aName, ...p.b },
    ];
  });
}

type T = (key: StringKey, vars?: Record<string, string | number>) => string;
const cornerColumns = (t: T): Column<CornerRow>[] => [
  { key: 'name', label: t('pred.fighter'), sort: (r) => r.name, render: (r) => <FighterName id={r.id} name={r.name} /> },
  { key: 'opponent', label: t('pred.against'), sort: (r) => r.opponent, render: (r) => <span className="dim">{r.opponent}</span> },
  { key: 'win', label: t('pred.wins'), numeric: true, sort: (r) => r.win, render: (r) => <strong>{pct(r.win)}</strong> },
  { key: 'ko', label: t('pred.byKo'), numeric: true, sort: (r) => r.ko, render: (r) => pct(r.ko) },
  { key: 'sub', label: t('pred.bySub'), numeric: true, sort: (r) => r.sub, render: (r) => pct(r.sub) },
  { key: 'dec', label: t('pred.byDec'), numeric: true, sort: (r) => r.dec, render: (r) => pct(r.dec) },
];

/** The same plain row of links the footer uses, for choosing the language. */
export function LanguagePicker() {
  const { locale } = useI18n();
  return (
    <span className="small dim">
      {LOCALES.map((l, i) => (
        <span key={l.key}>
          {i > 0 && ' · '}
          {l.key === locale ? (
            <strong>{l.label}</strong>
          ) : (
            <a
              href={`?lang=${l.key}`}
              lang={l.key}
              onClick={(e) => {
                e.preventDefault();
                setLocale(l.key);
              }}
            >
              {l.label}
            </a>
          )}
        </span>
      ))}
    </span>
  );
}

export function PredictionsPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { locale, t } = useI18n();
  const [file, setFile] = useState<CardsFile | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    void loadCards().then((f) => {
      if (live) setFile(f);
    });
    return () => {
      live = false;
    };
  }, []);

  const cards = [...(file?.cards ?? [])].sort((a, b) => (a.date < b.date ? -1 : 1));
  const card = cards.find((c) => c.slug === slug) ?? cards[0] ?? null;
  const record = file?.trackRecord ?? null;
  const settled = file?.settled ?? [];

  return (
    <div className="main">
      {/* No menu or tab bar here, and the iPhone app has no back button of its own. */}
      <p className="small row" style={{ margin: '12px 12px 0', justifyContent: 'space-between' }}>
        <Link to="/home">{t('back')}</Link>
        <LanguagePicker />
      </p>
      <div className="page">
        <div className="page-head">
          <h1>{t('pred.title')}</h1>
          <span className="sub">{t('pred.sub', { game: GAME_NAME })}</span>
        </div>

        {file === undefined && <p className="dim">{t('loading')}</p>}
        {file !== undefined && !card && <p className="dim">{t('pred.none')}</p>}

        {card && (
          <>
            {cards.length > 1 && (
              <Tabs
                tabs={cards.map((c) => ({ key: c.slug, label: c.name }))}
                active={card.slug}
                onChange={(key) => navigate(`/predictions/${key}`, { replace: true })}
              />
            )}

            <Panel title={card.name} flush>
              <p className="small dim" style={{ padding: '7px 9px 0', margin: 0 }}>
                {dateIn(locale, card.date)}
                {card.city ? ` · ${card.city}` : ''}
              </p>
              <table className="card-table">
                <thead>
                  <tr>
                    <th>{t('pred.division')}</th>
                    <th>{t('pred.fighter')}</th>
                    <th className="num">{t('pred.wins')}</th>
                    <th />
                    <th>{t('pred.fighter')}</th>
                    <th className="num">{t('pred.wins')}</th>
                    <th>{t('pred.likely')}</th>
                    <th className="num">{t('pred.judges')}</th>
                  </tr>
                </thead>
                <tbody>
                  {card.bouts.map((b, i) => {
                    const p = b.prediction;
                    const top = likeliest(b);
                    const aFav = !!p && p.a.win >= p.b.win;
                    return (
                      <tr key={i}>
                        <td className="small dim bt-div">
                          {b.divisionId ? DIVISION_BY_ID[b.divisionId].abbr : b.label}
                          {b.isTitleFight && (
                            <span className="tag champ" style={{ marginLeft: 4 }}>
                              {t('pred.titleFight')}
                            </span>
                          )}
                          <span style={{ marginLeft: 6 }}>{t('pred.rounds', { n: b.rounds })}</span>
                        </td>
                        <td className={`bt-name bt-a${p && aFav ? ' good' : ''}`}>
                          <FighterName id={b.aId} name={b.aName} />
                        </td>
                        <td className="num bt-ovr-a">{p ? aFav ? <strong>{pct(p.a.win)}</strong> : pct(p.a.win) : ''}</td>
                        <td className="dim center bt-vs">vs</td>
                        <td className={`bt-name bt-b${p && !aFav ? ' good' : ''}`}>
                          <FighterName id={b.bId} name={b.bName} />
                        </td>
                        <td className="num bt-ovr-b">{p ? !aFav ? <strong>{pct(p.b.win)}</strong> : pct(p.b.win) : ''}</td>
                        <td className="small bt-res">
                          {top ? (
                            t('pred.by', { name: top.name, method: t(METHOD_KEY[top.method]) })
                          ) : (
                            <span className="dim">{t('pred.notPredicted')}</span>
                          )}
                        </td>
                        <td className="num small bt-time" data-label={p ? t('pred.judges') : undefined}>
                          {p ? pct(p.distance) : ''}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Panel>

            <Panel title={t('pred.how')} flush>
              <DataTable rows={cornerRows(card)} columns={cornerColumns(t)} rowKey={(r) => r.key} initialSort="win" />
            </Panel>

            {settled.length > 0 && (
              <Panel title={t('pred.past')} flush>
                <p className="small dim" style={{ padding: '7px 9px 0', margin: 0 }}>
                  {t('pred.past.sum', {
                    cards: settled.length,
                    right: settled.reduce((n, c) => n + c.right, 0),
                    total: settled.reduce((n, c) => n + c.total, 0),
                  })}
                </p>
                <DataTable
                  rows={settled}
                  rowKey={(c) => c.slug}
                  columns={[
                    { key: 'date', label: t('pred.past.date'), sort: (c) => c.date, render: (c) => dateIn(locale, c.date) },
                    { key: 'name', label: t('pred.past.card'), sort: (c) => c.name, render: (c) => c.name },
                    {
                      key: 'right',
                      label: t('pred.past.right'),
                      numeric: true,
                      sort: (c) => c.right / c.total,
                      render: (c) => t('pred.past.of', { right: c.right, total: c.total }),
                    },
                  ]}
                />
              </Panel>
            )}

            <Panel title={t('pred.made')}>
              <p>{t('pred.made1', { game: GAME_NAME })}</p>
              {record && (
                <p>
                  {t('pred.made2', {
                    fights: record.fights,
                    from: dateIn(locale, record.from),
                    to: dateIn(locale, record.to),
                    accuracy: pct(record.accuracy),
                  })}
                </p>
              )}
              {record?.market && (
                <p>
                  {t(`pred.market.${record.market.verdict}`, {
                    fights: record.market.fights,
                    odds: pct(record.market.oddsAccuracy),
                    model: pct(record.market.modelAccuracy),
                  })}
                </p>
              )}
              <p className="provenance">{t('pred.made3', { date: dateIn(locale, file!.snapshotDate) })}</p>
            </Panel>
          </>
        )}
      </div>
    </div>
  );
}
